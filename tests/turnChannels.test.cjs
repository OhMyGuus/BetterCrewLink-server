const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { createSocket } = require('node:dgram');
const TurnServer = require('node-turn');
const Address = require('node-turn/lib/address');
const Allocation = require('node-turn/lib/allocation');
const { manageAllocations } = require('../dist/turnAllocations');
const { createLocalRoutes } = require('../dist/localRelay');

const loopback = '127.0.0.1';
const number = 0x4001;

async function socket(t) {
	const udp = createSocket('udp4');
	udp.bind(0, loopback);
	await once(udp, 'listening');
	t.after(() => udp.close());
	return udp;
}

async function setup(t, routes) {
	const listener = await socket(t);
	const client = await socket(t);
	const peer = await socket(t);
	const relayed = await socket(t);
	const server = new TurnServer();
	manageAllocations(server, routes);
	const allocation = Object.assign(Object.create(Allocation.prototype), {
		debug: server.debug.bind(server),
		sockets: [relayed],
		channelBindings: {},
		permissions: {},
	});
	server.allocations.test = allocation;
	function bind(channel = number, destination = peer) {
		const target = new Address(loopback, destination.address().port);
		const attributes = [];
		const reply = {
			addAttribute: (name) => attributes.push(name),
			resolve() {},
			reject(code) {
				attributes.push(code);
			},
		};
		server.emit(
			'channel_bind',
			{
				debug: allocation.debug,
				allocation,
				transport: { socket: listener, src: client.address(), get5Tuple: () => 'test' },
				getAttribute: (name) => (name === 'channel-number' ? channel : target),
			},
			reply
		);
		return attributes;
	}
	return { listener, client, peer, relayed, allocation, bind };
}

test('reciprocal local channels rewrite the header, strip padding and check both permissions', async (t) => {
	const routes = createLocalRoutes([]);
	const sender = await setup(t, routes);
	const receiver = await setup(t, routes);
	sender.bind(number, receiver.relayed);
	receiver.bind(number + 1, sender.relayed);
	const frame = Buffer.from([0x40, 1, 0, 2, 17, 18, 19, 20]);
	const send = () => sender.client.send(frame, sender.listener.address().port, loopback);
	const incoming = once(receiver.client, 'message', { signal: AbortSignal.timeout(1500) });
	send();
	const [data, from] = await incoming;
	assert.equal(from.port, receiver.listener.address().port);
	assert.deepEqual(data, Buffer.from([0x40, 2, 0, 2, 17, 18]));
	for (const { allocation } of [sender, receiver]) {
		allocation.permissions[loopback] = 0;
		const blocked = once(receiver.client, 'message', { signal: AbortSignal.timeout(80) });
		send();
		await assert.rejects(blocked, { name: 'AbortError' });
		allocation.permit(loopback);
	}
});

test('TURN authenticates successful channel binds and keeps rejected channels unbound', async (t) => {
	const { bind, allocation } = await setup(t);
	assert.ok(bind().includes('message-integrity'));
	assert.ok(bind(1).includes(400));
	assert.equal(allocation.channelBindings[1], undefined);
});

test('refreshing a TURN channel extends only its own ten-minute lifetime', async (t) => {
	const { bind, allocation } = await setup(t);
	const minute = 60_000;
	const other = await socket(t);
	t.mock.timers.enable({ apis: ['setTimeout'] });
	assert.ok(bind().includes('message-integrity'));
	assert.ok(bind(number + 1, other).includes('message-integrity'));
	t.mock.timers.tick(4 * minute);
	assert.ok(bind().includes('message-integrity'));
	t.mock.timers.tick(6 * minute);
	assert.ok(allocation.channelBindings[number]);
	assert.equal(allocation.channelBindings[number + 1], undefined);
	t.mock.timers.tick(4 * minute);
	assert.equal(allocation.channelBindings[number], undefined);
});

test('bound audio in both directions skips the control parser and keeps peer data intact', async (t) => {
	const { listener, client, peer, relayed, bind } = await setup(t);
	const control = t.mock.fn();
	const unbound = t.mock.fn();
	listener.on('message', control);
	relayed.on('message', unbound);
	bind();
	const timeout = { signal: AbortSignal.timeout(2000) };
	const payload = Buffer.from([0x40, 0x02, 0, 1, 42]);
	const frame = Buffer.concat([Buffer.from([0x40, 1, 0, payload.length]), payload]);
	const receive = once(peer, 'message', timeout);
	client.send(frame, listener.address().port, loopback);
	assert.deepEqual((await receive)[0], payload);
	assert.equal(control.mock.callCount(), 0);
	const response = once(client, 'message', timeout);
	peer.send(payload, relayed.address().port, loopback);
	const [reply, from] = await response;
	assert.equal(from.port, listener.address().port);
	assert.deepEqual(reply, frame);
	assert.equal(unbound.mock.callCount(), 0);
});

test('TURN still dispatches control traffic and peers without channels to the original handlers', async (t) => {
	const { listener, client, relayed, bind } = await setup(t);
	const control = new Promise((resolve) => listener.on('message', resolve));
	const unbound = new Promise((resolve) => relayed.on('message', resolve));
	bind();
	const message = Buffer.alloc(20);
	client.send(message, listener.address().port, loopback);
	client.send(message, relayed.address().port, loopback);
	assert.deepEqual(await Promise.all([control, unbound]), [message, message]);
});

test('TURN forwards only bound UDP channel payloads from the matching endpoint without padding', async (t) => {
	const { listener, client, peer, relayed, allocation, bind } = await setup(t);
	const other = await socket(t);
	bind();
	const port = listener.address().port;
	const frame = Buffer.from([0x40, 1, 0, 2, 17, 18, 0, 0]);
	const receive = once(peer, 'message', { signal: AbortSignal.timeout(1500) });
	other.send(Buffer.from([0x40, 1, 0, 2, 1, 1]), port, loopback);
	client.send(Buffer.from([0x40, 2, 0, 2, 2, 2]), port, loopback);
	client.send(Buffer.from([0x40, 1, 0, 8, 3, 3]), port, loopback);
	client.send(frame, port, loopback);
	const [payload, from] = await receive;
	assert.deepEqual(payload, Buffer.from([17, 18]));
	assert.equal(from.port, relayed.address().port);
	allocation.permissions[loopback] = 0;
	const forbidden = once(peer, 'message', { signal: AbortSignal.timeout(80) });
	client.send(frame, port, loopback);
	await assert.rejects(forbidden, { name: 'AbortError' });
});
