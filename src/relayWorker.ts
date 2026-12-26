import { once } from 'node:events';
import { parentPort, workerData } from 'node:worker_threads';
import TurnServer from 'node-turn';
import type { IntegratedRelaySettings } from './peerConfig';
import { manageAllocations } from './turnAllocations';
import { createLocalRoutes, type Link } from './localRelay';

// Each listener receives bursts from all peer pairs assigned to this worker.
const minimumReceiveBytes = 256 * 1024;

async function start(settings: IntegratedRelaySettings & { links?: Link[] }) {
	const { listeningIps, relayIps, externalIps, minPort, maxPort, listeningPort, debugLevel } = settings;
	const server = new TurnServer({
		listeningIps,
		relayIps,
		externalIps,
		minPort,
		maxPort,
		listeningPort,
		authMech: 'long-term',
		realm: 'crewlink',
		debugLevel,
	});
	manageAllocations(server, settings.links && createLocalRoutes(settings.links));
	server.addUser(settings.defaultUsername, settings.defaultPassword);
	server.start();
	if (!server.network.sockets.length) throw new Error('No TURN listener configured');
	await Promise.all(server.network.sockets.map((socket) => once(socket, 'listening')));
	for (const socket of server.network.sockets) {
		if (socket.getRecvBufferSize() < minimumReceiveBytes) socket.setRecvBufferSize(minimumReceiveBytes);
	}
	parentPort!.postMessage('ready');
}

void start(workerData);
