const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { io } = require('socket.io-client');
const { createSignalingServer } = require('../dist/signaling');

async function setup(t, relay, expectedServers = [], policy = { forceRelayOnly: false }) {
	const http = createServer();
	const service = createSignalingServer(http, { ...policy, iceServers: [] }, relay);
	const clients = [];
	t.after(async () => {
		for (const socket of clients) socket.close();
		await service.io.close();
	});
	await new Promise((resolve) => http.listen(0, '127.0.0.1', resolve));
	return {
		service,
		url: 'http://127.0.0.1:' + http.address().port,
		async connect() {
			const socket = io('http://127.0.0.1:' + http.address().port, {
				transports: ['websocket'],
				reconnection: false,
				forceNew: true,
			});
			clients.push(socket);
			const [config] = await next(socket, 'clientPeerConfig');
			assert.deepEqual(config, { ...policy, iceServers: expectedServers });
			return socket;
		},
	};
}

function next(socket, name) {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('Missing ' + name)), 3000);
		socket.once(name, (...args) => {
			clearTimeout(timer);
			resolve(args);
		});
	});
}

async function join(socket, clientId, host = false, room = 'ABCDEF') {
	const result = next(socket, 'setClients');
	socket.emit('leave');
	socket.emit('id', clientId - 1, clientId);
	socket.emit('join', room, clientId - 1, clientId, host);
	return (await result)[0];
}

test('sends the relay packet time with a leased TURN endpoint', async (t) => {
	const server = { urls: 'turn:127.0.0.1:3478?transport=udp' };
	const relay = { acquire: () => ({ server, release() {} }) };
	const { connect } = await setup(t, relay, [server], { forceRelayOnly: true, relayPacketTimeMs: 40 });
	await connect();
});

test('a compatibility check does not acquire TURN or participate in a lobby', async (t) => {
	const acquire = t.mock.fn();
	const { service, url } = await setup(t, { acquire });
	const socket = io(url, { transports: ['websocket'], auth: { capabilitiesOnly: true }, reconnection: false });
	t.after(() => socket.close());
	const config = t.mock.fn();
	socket.on('clientPeerConfig', config);
	await next(socket, 'connect');
	socket.emit('join', 'ABCDEF', 1, 1, true);
	const result = await socket.timeout(3000).emitWithAck('voice_capabilities');
	assert.deepEqual(result, { signaling: 1, mobileFrame: 1 });
	assert.equal(service.lobbyCount, 0);
	assert.equal(config.mock.callCount(), 0);
	assert.equal(acquire.mock.callCount(), 0);
});

test('a relay assignment lasts through lobby changes and ends on socket disconnect', async (t) => {
	const server = { urls: 'turn:127.0.0.1:3478?transport=udp' };
	const release = t.mock.fn();
	const acquire = t.mock.fn(() => ({ server, release }));
	const { connect, service } = await setup(t, { acquire }, [server]);
	const socket = await connect();
	await join(socket, 1, true);
	await join(socket, 1, true, 'ABCDEX');
	assert.equal(acquire.mock.callCount(), 1);
	assert.equal(release.mock.callCount(), 0);
	const disconnected = next(service.io.sockets.sockets.get(socket.id), 'disconnect');
	socket.close();
	await disconnected;
	assert.equal(release.mock.callCount(), 1);
});

test('15 players negotiate with matching identities and remove departed peers', async (t) => {
	const { connect, service } = await setup(t);
	const players = await Promise.all(Array.from({ length: 15 }, connect));
	const seen = players.map(() => new Set());
	players.forEach((s, i) => s.on('join', (id) => seen[i].add(id)));
	for (const [i, s] of players.entries()) {
		const existing = await join(s, i + 1, i === 0);
		assert.equal(Object.keys(existing).length, i);
		for (const id of Object.keys(existing)) seen[i].add(id);
	}
	const first = players[0],
		last = players[14];
	const signal = next(last, 'signal');
	const data = { type: 'offer', connectionId: 'test', sdp: 'test' };
	first.emit('signal', { to: last.id, data });
	assert.deepEqual(await signal, [{ from: first.id, client: { playerId: 0, clientId: 1 }, data }]);
	const vad = next(first, 'VAD');
	last.emit('VAD', true);
	assert.deepEqual(await vad, [{ activity: true, client: { playerId: 14, clientId: 15 }, socketId: last.id }]);
	assert.ok(seen.every((ids) => ids.size === 14));
	const left = next(first, 'setClients');
	last.close();
	const [remaining] = await left;
	assert.equal(Object.keys(remaining).length, 13);
	assert.ok(!remaining[first.id]);
	assert.equal(service.lobbyCount, 1);
});

test('three full lobbies isolate overlapping IDs, host changes, voice activity and mobile state', async (t) => {
	const { connect, service } = await setup(t);
	const rooms = await Promise.all(
		['ABCDEF', 'ABCDEX', 'ABCDXY'].map(async (code, index) => {
			const players = await Promise.all(Array.from({ length: 15 }, connect));
			const ids = new Set(players.map((socket) => socket.id));
			const hosts = [],
				voices = [],
				signals = [],
				updates = [];
			const mobile = await connect();
			const observer = players[14];
			observer.on('setHost', (id) => hosts.push(id));
			observer.on('VAD', (event) => voices.push(event.socketId));
			observer.on('signal', (event) => signals.push(event.from));
			mobile.on('signal', (event) => updates.push(event));
			for (const [i, socket] of players.entries()) {
				const roster = await join(socket, i + 1, i === 0, code);
				assert.deepEqual(
					Object.keys(roster).sort(),
					players
						.slice(0, i)
						.map((p) => p.id)
						.sort()
				);
			}
			const ready = next(mobile, 'setClients');
			mobile.emit('join', code + '_mobile', 42, 42, 'Crew');
			await ready;
			const request = next(players[0], 'signal');
			mobile.emit('signal', { to: players[0].id, data: { mobilePlayerInfo: { code, askingForHost: true } } });
			await request;
			return { code, index, players, observer, hosts, voices, signals, updates, mobile, ids };
		})
	);
	assert.equal(service.lobbyCount, rooms.length);
	await Promise.all(
		rooms.map(async ({ code, index, players, observer, mobile }) => {
			const foreign = rooms[(index + 1) % rooms.length];
			const data = { type: 'offer', connectionId: code, sdp: 'offer' };
			const frame = { gameState: { lobbyCode: code, players: [{ name: 'Crew', x: index }] } };
			const marker = next(mobile, 'signal');
			players[0].emit('signal', { to: foreign.code + '_mobile', data: frame });
			players[0].emit('signal', { to: code + '_mobile', data: frame });
			await marker;
			const done = next(observer, 'setHost');
			players[1].emit('setHost', code, 2);
			await done;
			for (const player of players.slice(0, -1)) {
				const delivered = next(observer, 'signal');
				player.emit('VAD', true);
				player.emit('signal', { to: foreign.observer.id, data });
				player.emit('signal', { to: observer.id, data });
				await delivered;
			}
		})
	);
	for (const room of rooms) {
		const senders = room.players.slice(0, -1).map((s) => s.id);
		assert.deepEqual(room.hosts, [1, 2]);
		assert.deepEqual(room.voices, senders);
		assert.deepEqual(room.signals, senders);
		assert.equal(room.updates.length, 1);
		assert.equal(room.updates[0].from, room.players[0].id);
		assert.equal(room.updates[0].data.gameState.players[0].x, room.index);
	}
	const [affected, ...others] = rooms;
	const changes = [];
	for (const room of others) room.observer.on('setClients', () => changes.push(room.code));
	const left = next(affected.observer, 'setClients');
	affected.players[1].close();
	const [remaining] = await left;
	assert.equal(Object.keys(remaining).length, 13);
	assert.ok(Object.keys(remaining).every((id) => affected.ids.has(id)));
	assert.deepEqual(affected.hosts, [1, 2, -1]);
	const replacement = await connect();
	const roster = await join(replacement, 2, true, affected.code);
	assert.equal(Object.keys(roster).length, 14);
	for (const room of others) {
		const barrier = next(room.observer, 'VAD');
		room.players[0].emit('VAD', true);
		await barrier;
		assert.deepEqual(room.hosts, [1, 2]);
	}
	assert.deepEqual(changes, []);
	assert.equal(service.lobbyCount, 3);
	const sockets = [replacement, ...rooms.flatMap((room) => [...room.players, room.mobile])].filter((s) => s.connected);
	await Promise.all(
		sockets.map(async (socket) => {
			const done = next(socket, 'new_lobbies');
			socket.emit('leave');
			socket.emit('lobbybrowser', true);
			await done;
		})
	);
	assert.equal(service.lobbyCount, 0);
});

test('mobile discovery includes only opted-in public hosts and withdraws access immediately', async (t) => {
	const { connect, service } = await setup(t);
	const [host, browser] = await Promise.all([connect(), connect()]);
	await join(host, 1, true);
	browser.emit('lobbybrowser', true);
	await next(browser, 'new_lobbies');
	const publish = async (mobileHost, gameState = 0) => {
		const update = next(browser, 'update_lobby');
		host.emit('lobby', 'ABCDEF', { isPublic: true, title: 'mobile', gameState, mobileHost });
		return (await update)[0];
	};
	const listing = await publish(undefined);
	const admit = () => browser.timeout(2000).emitWithAck('join_mobile_lobby', listing.id);
	assert.equal(await admit(), 1);
	expectEmpty();
	function expectEmpty() {
		assert.deepEqual(service.directory.list(true), []);
	}
	await publish('false');
	expectEmpty();
	await publish(true);
	assert.equal(service.directory.list(true)[0].mobileHost, true);
	assert.equal(service.directory.mobileCode(listing.id), 'ABCDEF');
	assert.equal(await admit(), 0);
	await publish(true, 1);
	assert.equal(await admit(), 1);
	assert.equal(service.directory.mobileCode(listing.id), undefined);
	await publish(false);
	assert.equal(await admit(), 1);
	expectEmpty();
	assert.equal(service.directory.mobileCode(listing.id), undefined);
	assert.equal(service.directory.list().length, 1);
});

test('late host, public listing, meeting and disconnect produce one consistent view', async (t) => {
	const { connect, service } = await setup(t);
	const [a, b, browser] = await Promise.all([connect(), connect(), connect()]);
	await join(a, 1);
	const host = next(a, 'setHost');
	await join(b, 2, true);
	assert.deepEqual(await host, [2]);
	browser.emit('lobbybrowser', true);
	assert.deepEqual(await next(browser, 'new_lobbies'), [[]]);
	const publish = async (gameState) => {
		const update = next(browser, 'update_lobby');
		b.emit('lobby', 'ABCDEF', { title: 'BCL', host: 'Bob', isPublic: true, gameState, mods: 'ehr' });
		return (await update)[0];
	};
	const listing = await publish(0);
	assert.equal(listing.mods, 'EHR');
	const admit = () => browser.timeout(2000).emitWithAck('join_lobby', listing.id);
	assert.equal(await admit(), 0);
	assert.equal((await publish(1)).id, listing.id);
	assert.equal(await admit(), 1);
	const removed = next(browser, 'remove_lobby');
	const reset = next(a, 'setHost');
	b.close();
	assert.deepEqual(await removed, [listing.id]);
	assert.deepEqual(await reset, [-1]);
	assert.equal(await admit(), 1);
	assert.equal(service.lobbyCount, 1);
});

test('leaving a numeric local room is idempotent and isolates the next lobby', async (t) => {
	const { connect, service } = await setup(t);
	const [a, b] = await Promise.all([connect(), connect()]);
	await join(a, 1, true, '-1234');
	await join(b, 2, false, '-1234');
	const refresh = next(a, 'setClients');
	await join(b, 2, true, 'NEXT');
	assert.deepEqual(await refresh, [{}]);
	assert.equal(service.lobbyCount, 2);
	a.emit('leave');
	a.emit('leave');
	const sync = next(a, 'new_lobbies');
	a.emit('lobbybrowser', true);
	await sync;
	assert.equal(service.lobbyCount, 1);
});

test('a mobile client can request a host and retain updates after joining voice', async (t) => {
	const { connect, service } = await setup(t);
	const [desktop, mobile, browser] = await Promise.all([connect(), connect(), connect()]);
	await join(desktop, 1, true);
	browser.emit('lobbybrowser', true);
	await next(browser, 'new_lobbies');
	const listed = next(browser, 'update_lobby');
	desktop.emit('lobby', 'ABCDEF', { isPublic: true, title: 'mobile', gameState: 0, mobileHost: true });
	await listed;
	const joined = next(mobile, 'setClients');
	mobile.emit('join', 'ABCDEF_mobile', 100001, 100001, 'Mobile');
	await joined;
	const beacon = next(mobile, 'signal');
	desktop.emit('signal', {
		to: 'ABCDEF_mobile',
		data: { mobileHostInfo: { isHostingMobile: true, isGameHost: true } },
	});
	assert.equal((await beacon)[0].from, desktop.id);
	const request = next(desktop, 'signal');
	mobile.emit('signal', { to: desktop.id, data: { mobilePlayerInfo: { code: 'ABCDEF', askingForHost: true } } });
	assert.equal((await request)[0].from, mobile.id);
	const frame = async (x) => {
		const update = next(mobile, 'signal');
		desktop.emit('signal', {
			to: 'ABCDEF_mobile',
			data: {
				gameState: {
					lobbyCode: 'ABCDEF',
					players: [{ id: 1, clientId: 2, name: 'Mobile', x, friendCode: 'private', objectPtr: 42 }],
				},
				lobbySettings: { maxDistance: 4 },
			},
		});
		const [{ data }] = await update;
		assert.equal(data.gameState.players[0].x, x);
		assert.equal(data.lobbySettings.maxDistance, 4);
		assert.ok(!data.gameState.players[0].friendCode);
		assert.ok(!data.gameState.players[0].objectPtr);
	};
	await frame(1);
	const ready = next(mobile, 'setClients');
	mobile.emit('join', 'ABCDEF', 1, 2, 'Mobile');
	mobile.emit('id', 1, 2);
	assert.ok((await ready)[0][desktop.id]);
	assert.equal(service.directory.list().length, 1);
	await frame(2);
	assert.equal(service.lobbyCount, 1);
});

test('mobile migration drops stale senders, invalid subscriptions and malformed versions', async (t) => {
	const { connect } = await setup(t);
	const [first, second, mobile] = await Promise.all([connect(), connect(), connect()]);
	await join(first, 1, true);
	await join(second, 2);
	const room = 'ABCDEF_mobile';
	const subscriptions = [];
	mobile.on('setClients', () => subscriptions.push(true));
	const subscribed = next(mobile, 'setClients');
	mobile.emit('join', room, 10, 10, '<b> </b>');
	mobile.emit('join', room, 10, 10, ' Crew ');
	await subscribed;
	const select = async (host) => {
		const found = next(host, 'signal');
		mobile.emit('signal', { to: host.id, data: { mobilePlayerInfo: { code: 'ABCDEF', askingForHost: true } } });
		assert.equal((await found)[0].from, mobile.id);
	};
	const player = {
		name: 'crew',
		id: 10,
		clientId: 10,
		x: 2,
		y: 3,
		isDead: false,
		isImpostor: false,
		inVent: false,
		disconnected: false,
	};
	const gameState = { lobbyCode: 'ABCDEF', gameState: 1, hostId: 1, players: [player] };
	const data = { protocolVersion: 1, gameState, lobbySettings: { maxDistance: 5 } };
	const send = (host, body) => host.emit('signal', { to: room, data: body });
	await select(first);
	assert.equal(subscriptions.length, 1);
	const legacy = next(mobile, 'signal');
	send(first, { gameState });
	assert.equal((await legacy)[0].from, first.id);
	await select(second);
	const update = next(mobile, 'signal');
	send(first, data);
	const barrier = next(first, 'new_lobbies');
	first.emit('lobbybrowser', true);
	await barrier;
	send(second, { ...data, protocolVersion: 2 });
	send(second, { ...data, gameState: { ...gameState, players: [{ ...player, x: null }] } });
	send(second, { ...data, gameState: { ...gameState, players: [{ ...player, disconnected: true }] } });
	send(second, { ...data, gameState: { ...gameState, hostId: 2 } });
	const [frame] = await update;
	assert.equal(frame.from, second.id);
	assert.equal(frame.data.protocolVersion, 1);
	assert.equal(frame.data.gameState.hostId, 2);
});

test('a mobile frame reaches 15 selected listeners without sending extra fields', async (t) => {
	const { connect } = await setup(t);
	const desktop = await connect();
	await join(desktop, 1, true);
	const players = Array.from({ length: 15 }, (_, id) => ({
		name: 'Voice' + id,
		id,
		x: id,
		y: -id,
		internal: 'private',
		ptr: 42,
		friendCode: 'private',
	}));
	const listeners = await Promise.all(players.map(() => connect()));
	for (const [i, socket] of listeners.entries()) {
		const ready = next(socket, 'setClients');
		socket.emit('join', 'ABCDEF_mobile', i, i, players[i].name);
		await ready;
		const request = next(desktop, 'signal');
		socket.emit('signal', { to: desktop.id, data: { mobilePlayerInfo: { code: 'ABCDEF', askingForHost: true } } });
		await request;
	}
	const delivered = Promise.all(listeners.map((s) => next(s, 'signal')));
	desktop.emit('signal', {
		to: 'ABCDEF_mobile',
		data: {
			gameState: { players, lobbyCode: 'ABCDEF', internal: 'private' },
			lobbySettings: { maxDistance: 6, internal: 'private' },
		},
	});
	for (const [{ data }] of await delivered) {
		assert.equal(data.gameState.players.length, 15);
		assert.deepEqual(data.gameState.players[14], { id: 14, name: 'Voice14', x: 14, y: -14 });
		assert.deepEqual(data.lobbySettings, { maxDistance: 6 });
		assert.doesNotMatch(JSON.stringify(data), /private|ptr/);
	}
});

test('legacy join without a preceding id and optional mobile signaling remain usable', async (t) => {
	const { connect } = await setup(t);
	const [a, b, mobile] = await Promise.all([connect(), connect(), connect()]);
	const joined = next(a, 'setClients');
	a.emit('join', 'TEST', 0, 1);
	await joined;
	assert.deepEqual(await join(b, 2, false, 'TEST'), { [a.id]: { playerId: 0, clientId: 1 } });
	await join(mobile, 3, false, 'TEST_mobile');
	const beacon = next(mobile, 'signal');
	a.emit('signal', { to: 'TEST_mobile', data: { mobileHostInfo: { isHostingMobile: true } } });
	assert.equal((await beacon)[0].from, a.id);
});

test('identity changes and repeated joins update one peer without renegotiating', async (t) => {
	const { connect } = await setup(t);
	const [a, b] = await Promise.all([connect(), connect()]);
	await join(a, 1);
	let joins = 0;
	a.on('join', () => joins++);
	const originalHost = next(a, 'setHost');
	await join(b, 2, true);
	assert.deepEqual(await originalHost, [2]);
	const identity = next(a, 'setClient');
	const host = next(a, 'setHost');
	b.emit('id', 4, 7);
	assert.deepEqual(await identity, [b.id, { playerId: 4, clientId: 7 }]);
	assert.deepEqual(await host, [7]);
	const refreshed = next(b, 'setClients');
	b.emit('join', 'ABCDEF', 4, 7, true);
	await refreshed;
	const vad = next(a, 'VAD');
	b.emit('VAD', true);
	assert.equal((await vad)[0].client.clientId, 7);
	assert.equal(joins, 1);
});

test('server drops stale offers across rooms and preserves room-scoped OBS updates', async (t) => {
	const { connect } = await setup(t);
	const [a, b, obs] = await Promise.all([connect(), connect(), connect()]);
	await join(a, 1, true);
	await join(b, 2, false, 'NEXT');
	await join(obs, 3, false, '123456789');
	const signals = [];
	b.on('signal', (message) => signals.push(message));
	a.emit('signal', { to: b.id, data: { type: 'offer' } });
	a.emit('signal', { to: 'NEXT', data: { type: 'offer' } });
	a.emit('signal', { to: 'NEXT', data: { overlayState: {} } });
	const update = next(obs, 'signal');
	a.emit('signal', { to: '123456789', data: { type: 'offer' } });
	a.emit('signal', { to: '123456789', data: { overlayState: { talking: true }, localTalking: true, gameState: {} } });
	assert.deepEqual((await update)[0].data, { overlayState: { talking: true }, localTalking: true });
	const roster = next(b, 'setClients');
	b.emit('join', 'ABCDEF', 1, 2);
	await roster;
	const delivered = next(b, 'signal');
	a.emit('signal', { to: b.id, data: { type: 'answer' } });
	a.emit('signal', { to: b.id, data: { type: 'answer', sdp: 'valid' } });
	await delivered;
	assert.deepEqual(
		signals.map((signal) => signal.data),
		[{ type: 'answer', sdp: 'valid' }]
	);
});

test('host migration withdraws the old listing and a browser refresh stays local', async (t) => {
	const { connect } = await setup(t);
	const [a, b, first, second] = await Promise.all([connect(), connect(), connect(), connect()]);
	await join(a, 1, true);
	await join(b, 2);
	let snapshots = 0;
	first.on('new_lobbies', () => snapshots++);
	first.emit('lobbybrowser', true);
	await next(first, 'new_lobbies');
	const update = next(first, 'update_lobby');
	a.emit('lobby', 'ABCDEF', { title: 'Original', isPublic: true, gameState: 0 });
	const [listing] = await update;
	second.emit('lobbybrowser', true);
	assert.deepEqual(await next(second, 'new_lobbies'), [[listing]]);
	const removed = next(first, 'remove_lobby');
	b.emit('setHost', 'ABCDEF', 2);
	assert.deepEqual(await removed, [listing.id]);
	const nextListing = next(first, 'update_lobby');
	b.emit('lobby', 'ABCDEF', { title: 'New host', isPublic: true, gameState: 0 });
	assert.equal((await nextListing)[0].title, 'New host');
	assert.equal(snapshots, 1);
});
