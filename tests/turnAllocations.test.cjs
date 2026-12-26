const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createSocket } = require('node:dgram');
const { once } = require('node:events');
const TurnServer = require('node-turn');
const { manageAllocations } = require('../dist/turnAllocations');

async function lease() {
	const socket = createSocket('udp4');
	socket.bind(0, '127.0.0.1');
	await once(socket, 'listening');
	return { sockets: [socket], timer: setTimeout(() => assert.fail('stale timer'), 5000).unref() };
}

test('releasing a TURN allocation closes its port without closing the listener or another peer', async (t) => {
	const server = new TurnServer({ listeningIps: ['127.0.0.1'] });
	manageAllocations(server);
	const leases = server.allocations;
	leases.a = await lease();
	leases.b = await lease();
	const [socket] = leases.a.sockets;
	const address = socket.address();
	const other = leases.b.sockets[0].address();
	t.after(() => {
		delete leases.b;
	});
	const closed = once(socket, 'close');
	delete leases.a;
	delete leases.a;
	await closed;
	assert.deepEqual(leases.b.sockets[0].address(), other);
	const reused = createSocket('udp4');
	reused.bind(address.port, address.address);
	await once(reused, 'listening');
	reused.close();
});

test('reusing a TURN tuple cancels the previous expiry without removing the new allocation', async () => {
	const server = new TurnServer();
	manageAllocations(server);
	const leases = server.allocations;
	const first = await lease();
	clearTimeout(first.timer);
	const second = await lease();
	first.timer = setTimeout(() => delete leases.a, 1);
	leases.a = first;
	const closed = once(first.sockets[0], 'close');
	leases.a = second;
	await closed;
	await require('node:timers/promises').setTimeout(10);
	assert.equal(leases.a, second);
	assert.equal(server.defaultLifetime, server.defaultAllocatetLifetime);
	assert.equal(server.maxAllocateTimeout, server.maxAllocateLifetime);
	delete leases.a;
});
