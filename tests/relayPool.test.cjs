const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSocket } = require('node:dgram');
const { once } = require('node:events');
const { planRelays, startRelayPool } = require('../dist/relayPool');
const loopback = '127.0.0.1';

function config(ports) {
	return {
		listeningPort: ports[0],
		additionalListeningPorts: ports.slice(1),
		minPort: 20000,
		maxPort: 20009,
		listeningIps: [loopback],
		relayIps: [loopback],
		externalIps: null,
		debugLevel: 'OFF',
		defaultUsername: 'fixture',
		defaultPassword: 'test',
	};
}

async function bind(port = 0) {
	const socket = createSocket('udp4');
	socket.bind(port, loopback);
	try {
		await once(socket, 'listening');
		return socket;
	} catch (error) {
		socket.close();
		throw error;
	}
}

test('relay ranges cover all allocation ports exactly once, including remainders', () => {
	const single = planRelays(config([3478]));
	assert.deepEqual(single, [{ listeningPort: 3478, minPort: 20000, maxPort: 20009 }]);
	const pool = planRelays(config([3478, 3479, 3480]));
	assert.deepEqual(
		pool.flatMap(({ minPort, maxPort }) => Array.from({ length: maxPort - minPort + 1 }, (_, i) => minPort + i)),
		Array.from({ length: 10 }, (_, i) => 20000 + i)
	);
});

test('TURN waits for every listener, rolls back a partial bind and releases all ports', async () => {
	const first = await bind();
	const second = await bind();
	const ports = [first.address().port, second.address().port];
	const settings = config(ports);
	first.close();
	try {
		await assert.rejects(startRelayPool(settings, loopback), { code: 'EADDRINUSE' });
	} finally {
		second.close();
	}
	const pool = await startRelayPool(settings, loopback);
	try {
		const leases = Array.from({ length: 4 }, () => pool.acquire());
		const sample = pool.sampleWorkers();
		assert.deepEqual(
			leases.map(({ server }) => server.urls),
			[...ports, ...ports].map((port) => 'turn:' + loopback + ':' + port + '?transport=udp')
		);
		for (let i = 0; i < 10; i++) {
			leases[1].release();
			leases[1] = pool.acquire();
			assert.equal(leases[1].server.urls, leases[3].server.urls);
		}
		for (const lease of leases) lease.release();
		const utilization = sample();
		assert.equal(utilization.length, ports.length);
		assert.ok(utilization.every((value) => value >= 0 && value <= 1));
		for (const port of ports) await assert.rejects(bind(port), { code: 'EADDRINUSE' });
	} finally {
		await pool.stop();
	}
	for (const port of ports) (await bind(port)).close();
});
