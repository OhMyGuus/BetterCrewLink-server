import type { Socket } from 'node:dgram';
import type TurnServer from 'node-turn';
import { endpoint, listen, routePeer, type Session } from './turnDatagrams';
import type { LocalRoutes } from './localRelay';

const channelLifetimeMs = 600_000;
type Binding = TurnServer.ChannelBinding;

function openSession(
	server: TurnServer,
	sessions: Map<string, Session>,
	source: string,
	{ transport, allocation }: Binding
) {
	const session: Session = {
		key: transport.get5Tuple(),
		allocation,
		expiry: new Map(),
		channels: new Map(),
		relay: allocation.sockets[0].address(),
	};
	routePeer(server, transport.socket, transport.src, session);
	sessions.set(source, session);
	allocation.sockets[0].once('close', () => {
		if (sessions.get(source) === session) sessions.delete(source);
		for (const { timer, unbind } of session.expiry.values()) {
			clearTimeout(timer);
			unbind?.();
		}
	});
	return session;
}

function bindChannel(server: TurnServer, session: Session, message: Binding, local?: LocalRoutes) {
	const { allocation, channels, expiry, relay, key } = session;
	const { transport } = message;
	const channel = message.getAttribute('channel-number');
	const peer = allocation.channelBindings[channel];
	const destination = endpoint(peer);
	const prior = expiry.get(channel);
	let unbind = prior?.unbind;
	if (local && !unbind && relay.address === peer.address) {
		const onSend = (error: Error | null) => {
			if (error) server.debug('ERROR', error.message);
		};
		unbind = local.bind(relay.port, peer.port, (frame) => {
			if (
				server.allocations[key] !== allocation ||
				channels.get(destination) !== channel ||
				!(allocation.permissions[peer.address] > Date.now())
			)
				return;
			frame.writeUInt16BE(channel);
			transport.socket.send(frame, transport.src.port, transport.src.address, onSend);
		});
	}
	channels.set(destination, channel);
	clearTimeout(prior?.timer);
	const timer = setTimeout(() => {
		unbind?.();
		delete allocation.channelBindings[channel];
		expiry.delete(channel);
		channels.delete(destination);
	}, channelLifetimeMs).unref();
	expiry.set(channel, { timer, unbind });
}

/** Routes authenticated TURN channel bindings and their UDP payloads (RFC 8656 §12). */
export function manageChannels(server: TurnServer, local?: LocalRoutes) {
	const listeners = new WeakMap<Socket, Map<string, Session>>();
	server.prependListener('channel_bind', (message, reply) => {
		const { allocation, transport } = message;
		const resolve = reply.resolve.bind(reply);
		reply.resolve = () => {
			let sessions = listeners.get(transport.socket);
			if (!sessions) {
				sessions = listen(server, transport.socket, local);
				listeners.set(transport.socket, sessions);
			}
			const source = endpoint(transport.src);
			const active = sessions.get(source);
			const session = active?.allocation === allocation ? active : openSession(server, sessions, source, message);
			bindChannel(server, session, message, local);
			reply.addAttribute('message-integrity');
			resolve();
		};
	});
}
