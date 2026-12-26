const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parsePeerConfig } = require('../dist/peerConfig');

test('the example starts without a shared relay password', () => {
	const source = require('node:fs').readFileSync(require.resolve('../config/peerConfig.example.yml'), 'utf8');
	const { integratedRelay } = parsePeerConfig(source);
	assert.equal(integratedRelay.enabled, false);
	assert.equal(integratedRelay.defaultPassword, '');
});

test('partial ICE settings retain relay defaults and accept explicit local-only networks', () => {
	const config = parsePeerConfig('iceServers: []');
	assert.equal(config.integratedRelay.enabled, false);
	assert.equal(config.forceRelayOnly, false);
	assert.deepEqual(config.iceServers, []);
	assert.equal(parsePeerConfig('integratedRelay: {enabled: false}').integratedRelay.listeningPort, 3478);
});

test('accepts custom TURN networks and a configured built-in relay', () => {
	const server = {
		urls: ['turn:turn.example.org:3478?transport=udp', 'turns:[::1]:5349?transport=tcp'],
		username: 'example',
		credential: 'test',
	};
	const parsed = parsePeerConfig(JSON.stringify({ forceRelayOnly: true, iceServers: [server] }));
	assert.deepEqual(parsed.iceServers, [server]);
	assert.equal(parsed.forceRelayOnly, true);
	assert.equal(
		parsePeerConfig('forceRelayOnly: true\nintegratedRelay: {enabled: true, defaultUsername: u, defaultPassword: p}')
			.integratedRelay.enabled,
		true
	);
});

test('only accepts supported packet times for mandatory relay traffic', () => {
	const config = { forceRelayOnly: true, iceServers: [{ urls: 'turn:relay.example.org', username: 'test', credential: 'test' }] };
	const parse = (overrides) => parsePeerConfig(JSON.stringify({ ...config, ...overrides }));
	assert.equal(parse({}).relayPacketTimeMs, undefined);
	for (const relayPacketTimeMs of [20, 40]) {
		assert.equal(parse({ relayPacketTimeMs }).relayPacketTimeMs, relayPacketTimeMs);
	}
	for (const relayPacketTimeMs of [0, 10, 30, 60, '40', null]) {
		assert.throws(() => parse({ relayPacketTimeMs }), /relayPacketTimeMs/);
	}
	assert.throws(() => parse({ forceRelayOnly: false, relayPacketTimeMs: 40 }), /relayPacketTimeMs/);
});

test('rejects conflicting TURN listeners and insufficient allocation ranges', () => {
	const base = { enabled: true, defaultUsername: 'u', defaultPassword: 'p', minPort: 49000, maxPort: 49001 };
	for (const ports of [[3478], [3490, 3490], [0], [65536], [49000], [3500, 3501], 'extra', null]) {
		assert.throws(
			() => parsePeerConfig(JSON.stringify({ integratedRelay: { ...base, additionalListeningPorts: ports } })),
			/port/i
		);
	}
});

test('rejects unusable policies without printing the configuration', () => {
	for (const source of [
		'forceRelayOnly: true',
		'iceServers: [invalid]',
		'iceServers: [{urls: "turn:host"}]',
		'forceRelayOnly: "false"',
		'integratedRelay: {enabled: true}',
		'iceServers: [{urls: "stun:host:65536"}]',
		'iceServers: [{credential: example-secret',
	]) {
		assert.throws(
			() => parsePeerConfig(source),
			(err) => !String(err).includes('example-secret')
		);
	}
});
