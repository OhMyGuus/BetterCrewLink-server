import YAML from 'yaml';
import path from 'path';
import fs from 'fs';
import type { PeerConfig as ClientPeerConfig } from './protocol/events';
import { ICEServer } from './ICEServer';
import { planRelays } from './relayPool';

const PEER_CONFIG_PATH = path.join(__dirname, '..', 'config', 'peerConfig.yml');

export interface IntegratedRelaySettings {
	enabled: boolean;
	listeningIps: string[];
	relayIps: string[];
	externalIps: string | Record<string, string> | null;
	minPort: number;
	maxPort: number;
	listeningPort: number;
	additionalListeningPorts: number[];
	debugLevel: 'OFF' | 'FATAL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE' | 'ALL';
	defaultUsername: string;
	defaultPassword: string;
}

interface PeerConfig extends ClientPeerConfig {
	integratedRelay: IntegratedRelaySettings;
}

const DEFAULT_PEER_CONFIG: PeerConfig = {
	forceRelayOnly: false,
	integratedRelay: {
		enabled: false,
		listeningIps: ['0.0.0.0'],
		relayIps: [],
		externalIps: null,
		minPort: 49152,
		maxPort: 65535,
		listeningPort: 3478,
		additionalListeningPorts: [],
		debugLevel: 'INFO',
		defaultUsername: '',
		defaultPassword: '',
	},
	iceServers: [
		{
			urls: 'stun:stun.l.google.com:19302',
		},
	],
};

function validPort(port: number): boolean {
	return Number.isInteger(port) && port > 0 && port <= 65535;
}

function validServer(server: ICEServer): boolean {
	if (!server || typeof server !== 'object') return false;
	const urls = Array.isArray(server.urls) ? server.urls : [server.urls];
	return (
		urls.length > 0 &&
		urls.every((url) => {
			if (typeof url !== 'string') return false;
			const match =
				/^(stun|turn|turns):(\[[\da-fA-F:.]+\]|[a-zA-Z0-9.-]+)(?::(\d{1,5}))?(?:\?transport=(tcp|udp))?$/.exec(url);
			if (!match) return false;
			const [, scheme, host, port, transport] = match;
			if (port && !validPort(Number(port))) return false;
			if (
				!host.startsWith('[') &&
				host.split('.').some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
			)
				return false;
			try {
				new URL('http://' + host);
			} catch {
				return false;
			}
			if (scheme === 'stun') return !transport;
			return (
				!(scheme === 'turns' && transport === 'udp') &&
				typeof server.username === 'string' &&
				!!server.username.trim() &&
				typeof server.credential === 'string' &&
				!!server.credential
			);
		})
	);
}

export function parsePeerConfig(source: string): PeerConfig {
	let raw;
	try {
		raw = YAML.parse(source);
	} catch {
		throw new Error('Invalid peerConfig.yml syntax');
	}
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Expected peer configuration');
	const { forceRelayOnly = false, relayPacketTimeMs, iceServers = DEFAULT_PEER_CONFIG.iceServers, integratedRelay = {} } = raw;
	if (typeof forceRelayOnly !== 'boolean' || !Array.isArray(iceServers) || !iceServers.every(validServer)) {
		throw new Error('Invalid ICE servers or relay policy');
	}
	if (relayPacketTimeMs !== undefined && (!forceRelayOnly || (relayPacketTimeMs !== 20 && relayPacketTimeMs !== 40))) {
		throw new Error('relayPacketTimeMs requires forceRelayOnly and must be 20 or 40');
	}
	if (!integratedRelay || typeof integratedRelay !== 'object' || Array.isArray(integratedRelay)) {
		throw new Error('Invalid integrated relay');
	}
	const relay: IntegratedRelaySettings = { ...DEFAULT_PEER_CONFIG.integratedRelay, ...integratedRelay };
	if (
		typeof relay.enabled !== 'boolean' ||
		!['OFF', 'FATAL', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'TRACE', 'ALL'].includes(relay.debugLevel)
	) {
		throw new Error('Invalid relay mode or log level');
	}
	if (relay.enabled) {
		if (
			typeof relay.defaultUsername !== 'string' ||
			!relay.defaultUsername.trim() ||
			typeof relay.defaultPassword !== 'string' ||
			!relay.defaultPassword ||
			![relay.minPort, relay.maxPort, relay.listeningPort].every(validPort) ||
			relay.minPort > relay.maxPort
		) {
			throw new Error('Check relay credentials and port range');
		}
		planRelays(relay);
	} else if (
		forceRelayOnly &&
		!iceServers.some((server: ICEServer) => [server.urls].flat().some((url) => /^turns?:/.test(url)))
	) {
		throw new Error('Relay-only mode requires TURN');
	}
	return { forceRelayOnly, relayPacketTimeMs, integratedRelay: relay, iceServers };
}

export default fs.existsSync(PEER_CONFIG_PATH)
	? parsePeerConfig(fs.readFileSync(PEER_CONFIG_PATH, 'utf8'))
	: DEFAULT_PEER_CONFIG;
