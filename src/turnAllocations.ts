import type TurnServer from 'node-turn';
import { manageChannels } from './turnChannels';
import type { LocalRoutes } from './localRelay';

type Allocation = TurnServer['allocations'][string];

function release(allocation: Allocation | undefined) {
	if (!allocation) return;
	clearTimeout(allocation.timer);
	for (const socket of allocation.sockets) socket.close();
}

/** Couples relay socket lifetimes to node-turn's allocation table. */
export function manageAllocations(server: TurnServer, local?: LocalRoutes) {
	guardAllocateRequests(server);
	manageChannels(server, local);
	// The refresh handler and the constructor use different names for these durations in seconds.
	server.defaultLifetime = server.defaultAllocatetLifetime;
	server.maxAllocateTimeout = server.maxAllocateLifetime;
	server.allocations = new Proxy(server.allocations, {
		set(table, key: string, value: Allocation) {
			if (table[key] !== value) release(table[key]);
			return Reflect.set(table, key, value);
		},
		deleteProperty(table, key: string) {
			release(table[key]);
			return Reflect.deleteProperty(table, key);
		},
	});
}

// node-turn skips the allocation lookup for Allocate, including UDP retransmissions.
function guardAllocateRequests(server: TurnServer) {
	const listeners = server.listeners('allocate');
	if (listeners.length !== 1) throw new Error('Expected one TURN allocation handler');
	const [allocate] = listeners;
	const pending = new Set<string>();
	server.off('allocate', allocate).on('allocate', (message, reply) => {
		const key = message.transport.get5Tuple();
		const active = server.allocations[key];
		if (active) {
			if (active.transactionID !== message.transactionID || active.user.username !== message.user.username)
				return reply.reject(437, 'Allocation Mismatch');
			message.allocation = { ...active, update: () => active.update(active.lifetime) };
			return allocate(message, reply);
		}
		if (pending.has(key)) return reply.discard();
		pending.add(key);
		allocate(message, {
			addAttribute: reply.addAttribute.bind(reply),
			resolve() {
				pending.delete(key);
				reply.resolve();
			},
			reject(code, reason) {
				pending.delete(key);
				reply.reject(code, reason);
			},
			discard() {
				pending.delete(key);
				reply.discard();
			},
		});
	});
}
