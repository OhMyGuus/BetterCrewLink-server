import type { RemoteInfo, Socket } from 'node:dgram';
import type TurnServer from 'node-turn';
import Address from 'node-turn/lib/address';
import type { LocalRoutes } from './localRelay';

type Endpoint = { address: string; port: number };
type Datagram = (data: Buffer<ArrayBuffer>, from: RemoteInfo) => void;

export interface Session {
	key: string;
	allocation: TurnServer['allocations'][string];
	expiry: Map<number, { timer: NodeJS.Timeout; unbind?: () => void }>;
	channels: Map<string, number>;
	relay: Endpoint;
}

const headerBytes = 4;
const maximumPadding = 3;
const channelMask = 0xc0;
const channelPrefix = 0x40;

export function endpoint({ address, port }: Endpoint) {
	return address + ':' + port;
}

function source(from: RemoteInfo) {
	// Match node-turn's expanded IPv6 representation of the authenticated source.
	return endpoint(from.family === 'IPv6' ? new Address(from.address, from.port) : from);
}

// Each node-turn socket starts with a single message handler for its default path.
function dispatch(socket: Socket, select: (fallback?: Datagram) => Datagram) {
	const [fallback] = socket.listeners('message');
	if (fallback) socket.off('message', fallback);
	socket.on('message', select(fallback));
}

function reportSendError(server: TurnServer) {
	return (error: Error | null) => {
		if (error) server.debug('ERROR', error.message);
	};
}

export function listen(server: TurnServer, listener: Socket, local?: LocalRoutes) {
	const sessions = new Map<string, Session>();
	const onSend = reportSendError(server);
	dispatch(listener, (control) => (frame, from) => {
		if ((frame[0] & channelMask) !== channelPrefix) return control?.(frame, from);
		if (frame.length < headerBytes) return;
		const length = frame.readUInt16BE(2);
		const padding = frame.length - headerBytes - length;
		if (padding < 0 || padding > maximumPadding) return;
		const session = sessions.get(source(from));
		if (!session || server.allocations[session.key] !== session.allocation) return;
		const { channelBindings, permissions, sockets } = session.allocation;
		const peer = channelBindings[frame.readUInt16BE(0)];
		if (!peer || !(permissions[peer.address] > Date.now())) return;
		if (local && peer.address === session.relay.address) {
			const channelData = padding ? frame.subarray(0, headerBytes + length) : frame;
			if (local.send(session.relay.port, peer.port, channelData)) return;
		}
		sockets[0].send(frame, headerBytes, length, peer.port, peer.address, onSend);
	});
	return sessions;
}

export function routePeer(server: TurnServer, listener: Socket, client: Endpoint, session: Session) {
	const { allocation, channels, key } = session;
	const onSend = reportSendError(server);
	dispatch(allocation.sockets[0], (indication) => (data, from) => {
		if (server.allocations[key] !== allocation) return;
		const channel = channels.get(source(from));
		if (channel === undefined) return indication?.(data, from);
		const peer = allocation.channelBindings[channel];
		if (!peer || !(allocation.permissions[peer.address] > Date.now())) return;
		// UDP ChannelData needs no padding. The peer payload is opaque.
		const frame = Buffer.allocUnsafe(headerBytes + data.length);
		frame.writeUInt16BE(channel);
		frame.writeUInt16BE(data.length, 2);
		data.copy(frame, headerBytes);
		listener.send(frame, client.port, client.address, onSend);
	});
}
