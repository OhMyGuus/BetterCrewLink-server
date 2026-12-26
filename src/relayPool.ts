import { once } from 'node:events';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { IntegratedRelaySettings } from './peerConfig';
import type { ICEServer } from './ICEServer';
import { canRouteLocally, linkWorkers } from './localRelay';

const startupTimeoutMs = 10000;

export function planRelays(settings: IntegratedRelaySettings) {
	const { listeningPort, additionalListeningPorts, minPort, maxPort } = settings;
	if (!Array.isArray(additionalListeningPorts)) throw new Error('Expected additional TURN listening ports');
	const ports = [listeningPort, ...additionalListeningPorts];
	const size = maxPort - minPort + 1;
	if (
		new Set(ports).size !== ports.length ||
		ports.length > size ||
		ports.some((port) => !Number.isInteger(port) || port < 1 || port > 65535 || (port >= minPort && port <= maxPort))
	) {
		throw new Error('TURN listener ports must be unique and separate from the allocation range');
	}
	return ports.map((port, index) => ({
		listeningPort: port,
		minPort: minPort + Math.floor((index * size) / ports.length),
		maxPort: minPort + Math.floor(((index + 1) * size) / ports.length) - 1,
	}));
}

export async function startRelayPool(settings: IntegratedRelaySettings, hostname: string) {
	const plan = planRelays(settings);
	const links = canRouteLocally(settings.relayIps, settings.listeningIps) ? linkWorkers(plan) : undefined;
	const workers: Worker[] = [];
	const stop = async () => {
		await Promise.all(workers.map((worker) => worker.terminate()));
	};
	try {
		await Promise.all(
			plan.map(async (range, i) => {
				const worker = new Worker(join(__dirname, 'relayWorker.js'), {
					workerData: { ...settings, ...range, links: links?.[i] },
					transferList: links?.[i].map(({ port }) => port),
				});
				workers.push(worker);
				await once(worker, 'message', { signal: AbortSignal.timeout(startupTimeoutMs) });
			})
		);
	} catch (error) {
		await stop();
		throw error;
	}
	const endpoints = plan.map(({ listeningPort }) => ({
		active: 0,
		server: {
			urls: 'turn:' + hostname + ':' + listeningPort + '?transport=udp',
			username: settings.defaultUsername,
			credential: settings.defaultPassword,
		} satisfies ICEServer,
	}));
	return {
		acquire() {
			const endpoint = endpoints.reduce((best, candidate) => (candidate.active < best.active ? candidate : best));
			endpoint.active++;
			return {
				server: endpoint.server,
				release() {
					endpoint.active--;
				},
			};
		},
		utilization: () => workers.map((worker) => worker.performance.eventLoopUtilization().utilization),
		sampleWorkers() {
			const start = workers.map((worker) => worker.performance.eventLoopUtilization());
			return () =>
				workers.map((worker, i) => {
					const { active, idle } = worker.performance.eventLoopUtilization(start[i]);
					// Worker idle time and elapsed time can have different clock resolutions.
					return active > 0 ? active / (active + Math.max(0, idle)) : 0;
				});
		},
		stop,
	};
}
