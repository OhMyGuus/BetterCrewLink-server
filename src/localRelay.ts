import { MessageChannel, type MessagePort } from 'node:worker_threads';
import { isIPv4 } from 'node:net';
import { createBatchSender, deliverBatch, type Receiver } from './relayBatch';

type Range = { minPort: number; maxPort: number };
export type Link = Range & { port: MessagePort };
type Deliver = Receiver['deliver'];
type Forward = (frame: Buffer) => boolean;
type Update = { key: number; binding: number | null } | Uint8Array | { acknowledged: number };

const portCount = 65536;
const acknowledgeEvery = 64;
const maxLinkedWorkers = 8;

function routeKey(from: number, to: number) {
	return from * portCount + to;
}

/** Port pairs identify peers only within a single concrete relay address. */
export function canRouteLocally(relayIps?: string[], listeningIps?: string[]) {
	const ips = relayIps?.length ? relayIps : listeningIps;
	return Array.isArray(ips) && ips.length === 1 && isIPv4(ips[0]) && ips[0] !== '0.0.0.0';
}

export function linkWorkers(ranges: Range[]) {
	const links: Link[][] = ranges.map(() => []);
	// Bound the number of pairwise links. Larger pools use UDP between workers.
	if (ranges.length > maxLinkedWorkers) return links;
	for (let i = 0; i < ranges.length; i++) {
		for (let j = i + 1; j < ranges.length; j++) {
			const { port1, port2 } = new MessageChannel();
			links[i].push({ ...ranges[j], port: port1 });
			links[j].push({ ...ranges[i], port: port2 });
		}
	}
	return links;
}

function attach(port: MessagePort, receivers: Map<number, Receiver>, remote: Map<number, Forward>) {
	const sender = createBatchSender(port);
	let received = 0;
	port.on('message', (update: Update) => {
		if ('acknowledged' in update) {
			sender.acknowledge(update.acknowledged);
			return;
		}
		if ('binding' in update) {
			const { key, binding: generation } = update;
			if (generation === null) remote.delete(key);
			else remote.set(key, (frame) => sender.send(key, generation, frame));
			return;
		}
		received += deliverBatch(update, receivers);
		if (received >= acknowledgeEvery) {
			port.postMessage({ acknowledged: received });
			received = 0;
		}
	});
}

/** Advertise only bound reverse paths. Congested links fall back to normal UDP delivery. */
export function createLocalRoutes(links: Link[]) {
	const receivers = new Map<number, Receiver>();
	const remote = new Map<number, Forward>();
	let generation = 0;
	for (const { port } of links) attach(port, receivers, remote);
	return {
		bind(to: number, from: number, deliver: Deliver) {
			const key = routeKey(from, to);
			const link = links.find(({ minPort, maxPort }) => from >= minPort && from <= maxPort);
			generation = (generation + 1) >>> 0;
			const receiver = { generation, deliver };
			receivers.set(key, receiver);
			link?.port.postMessage({ key, binding: receiver.generation });
			return () => {
				if (receivers.get(key) !== receiver) return;
				receivers.delete(key);
				link?.port.postMessage({ key, binding: null });
			};
		},
		send(from: number, to: number, frame: Buffer) {
			const key = routeKey(from, to);
			const local = receivers.get(key);
			if (!local) return remote.get(key)?.(frame) ?? false;
			local.deliver(frame);
			return true;
		},
	};
}

export type LocalRoutes = ReturnType<typeof createLocalRoutes>;
