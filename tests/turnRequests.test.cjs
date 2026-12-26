const { test } = require('node:test');
const assert = require('node:assert/strict');
const TurnServer = require('node-turn');
const { manageAllocations } = require('../dist/turnAllocations');

function allocate(server, transactionID, username = 'local') {
	return new Promise((resolve, reject) => {
		const address = { address: '127.0.0.1', port: 3478 };
		const attributes = new Map();
		server.emit(
			'allocate',
			{
				server,
				transactionID,
				user: { username },
				debug: server.debug.bind(server),
				transport: { src: address, dst: address, get5Tuple: () => 'peer', revert: () => ({}) },
				getAttribute: (name) => (name === 'requested-transport' ? 17 : undefined),
			},
			{
				addAttribute: (name, value) => attributes.set(name, value),
				resolve: () => resolve(attributes.get('xor-relayed-address').port),
				discard: () => resolve(undefined),
				reject: (code, reason) => reject(new Error(code + ' ' + reason)),
			}
		);
	});
}

test('repeated TURN Allocate requests preserve the relayed port, lifetime and peer permissions', async (t) => {
	const server = new TurnServer({ listeningIps: ['127.0.0.1'] });
	manageAllocations(server);
	t.after(() => {
		delete server.allocations.peer;
	});
	const port = await allocate(server, 'a');
	const first = server.allocations.peer;
	first.permit('127.0.0.1');
	assert.equal(await allocate(server, 'a'), port);
	await new Promise((resolve) => setTimeout(resolve, 10));
	assert.equal(server.allocations.peer, first);
	assert.ok(first.permissions['127.0.0.1'] > Date.now());
	await assert.rejects(allocate(server, 'b'), /437/);
	await assert.rejects(allocate(server, 'a', 'other'), /437/);
	assert.equal(server.allocations.peer, first);
});

test('overlapping TURN requests bind only once and a released tuple can be allocated again', async (t) => {
	const server = new TurnServer({ listeningIps: ['127.0.0.1'] });
	manageAllocations(server);
	t.after(() => {
		delete server.allocations.peer;
	});
	const [port, duplicate] = await Promise.all([allocate(server, 'a'), allocate(server, 'a')]);
	assert.equal(duplicate, undefined);
	assert.equal(await allocate(server, 'a'), port);
	delete server.allocations.peer;
	assert.ok(await allocate(server, 'b'));
});
