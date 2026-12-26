const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const { canRouteLocally, createLocalRoutes, linkWorkers } = require('../dist/localRelay');

test('only unambiguous relay addresses use internal port routes', () => {
	assert.equal(canRouteLocally(), false);
	assert.equal(canRouteLocally([], []), false);
	assert.equal(canRouteLocally([], ['0.0.0.0']), false);
	assert.equal(canRouteLocally([], ['127.0.0.1']), true);
	assert.equal(canRouteLocally(['127.0.0.1'], ['0.0.0.0']), true);
	assert.equal(canRouteLocally(['127.0.0.1', '127.0.0.2'], ['127.0.0.1']), false);
});

test('local delivery needs reciprocal endpoints and stops on unbind', () => {
	const local = createLocalRoutes([]);
	const received = [];
	const release = local.bind(4001, 4002, (frame) => received.push(frame[4]));
	const frame = Buffer.from([64, 1, 0, 1, 55]);
	assert.equal(local.send(4001, 4002, frame), false);
	assert.equal(local.send(4003, 4001, frame), false);
	assert.equal(local.send(4002, 4001, frame), true);
	release();
	assert.equal(local.send(4002, 4001, frame), false);
	assert.deepEqual(received, [55]);
});

async function connectedRoutes(t) {
	const links = linkWorkers([
		{ minPort: 4000, maxPort: 4009 },
		{ minPort: 4010, maxPort: 4019 },
	]);
	t.after(() => links.flat().forEach(({ port }) => port.close()));
	const a = createLocalRoutes(links[0]);
	const b = createLocalRoutes(links[1]);
	const waitForBinding = once(links[0][0].port, 'message');
	const received = [];
	const release = b.bind(4010, 4001, (frame) => received.push([...frame]));
	await waitForBinding;
	return { a, b, links, received, release };
}

test('a saturated worker link falls back to UDP until the receiver catches up', { timeout: 3000 }, async (t) => {
	const { a, links } = await connectedRoutes(t);
	const acknowledged = once(links[0][0].port, 'message');
	const send = () => a.send(4001, 4010, Buffer.from([64, 1, 0, 1, 42]));
	let count = 0;
	while (count < 1024 && send()) count++;
	assert.ok(count > 0 && count < 1024);
	assert.equal(send(), false);
	const [update] = await acknowledged;
	assert.ok(update.acknowledged > 0);
	assert.equal(send(), true);
});

test('workers deliver only to current bindings and retain packet boundaries', { timeout: 3000 }, async (t) => {
	const { a, b, links, received, release } = await connectedRoutes(t);
	const frame = Buffer.from([64, 1, 0, 2, 17, 18]);
	assert.equal(a.send(4001, 4011, frame), false);
	assert.equal(a.send(4002, 4010, frame), false);
	const arrived = once(links[1][0].port, 'message');
	const second = Buffer.from([64, 1, 0, 1, 19]);
	assert.equal(a.send(4001, 4010, Buffer.alloc(8192)), false);
	assert.equal(a.send(4001, 4010, frame), true);
	assert.equal(a.send(4001, 4010, second), true);
	await arrived;
	assert.deepEqual(received, [[...frame], [...second]]);
	const removed = once(links[0][0].port, 'message');
	const stale = once(links[1][0].port, 'message');
	assert.equal(a.send(4001, 4010, frame), true);
	release();
	const replacement = b.bind(4010, 4001, () => received.push('stale'));
	await stale;
	assert.equal(received.length, 2);
	await removed;
	replacement();
	await new Promise((resolve) =>
		links[0][0].port.on('message', (msg) => {
			if (msg.binding === null) resolve();
		})
	);
	assert.equal(a.send(4001, 4010, frame), false);
});
