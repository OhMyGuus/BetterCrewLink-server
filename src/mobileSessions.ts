import type { VoiceServer as Server, VoiceSocket as Socket } from './voiceSocket';
import type { VoiceLobby } from './voiceLobby';
import { decodeMobileFrame } from './protocol/mobileFrame';
import { record } from './protocol/peerSignal';

interface Subscriber {
	code: string;
	name: string;
	host?: string;
}

function normalizedName(value: unknown): string {
	return typeof value === 'string'
		? value
				.replace(/<[^>]*>/g, '')
				.replace(/\s+/g, ' ')
				.trim()
				.toLowerCase()
		: '';
}

const suffix = '_mobile';

export class MobileSessions {
	private readonly subscribers = new Map<string, Map<string, Subscriber>>();

	constructor(private readonly io: Server) {}

	subscribe(socket: Socket, room: string, username: unknown): Subscriber | undefined {
		if (!room.endsWith(suffix) || room.length <= suffix.length) return;
		const code = room.slice(0, -suffix.length);
		const name = normalizedName(username);
		if (!name && username !== false) return;
		const clients = this.subscribers.get(code) ?? new Map<string, Subscriber>();
		const subscription = { code, name };
		clients.set(socket.id, subscription);
		this.subscribers.set(code, clients);
		socket.emit('setClients', {});
		return subscription;
	}

	unsubscribe(socket: Socket, subscription?: Subscriber) {
		if (!subscription) return;
		const clients = this.subscribers.get(subscription.code);
		clients?.delete(socket.id);
		if (!clients?.size) this.subscribers.delete(subscription.code);
	}

	request(
		socket: Socket,
		subscription: Subscriber | undefined,
		target: VoiceLobby | undefined,
		to: string,
		data: unknown
	): boolean {
		if (!record(data) || !('mobilePlayerInfo' in data)) return false;
		const info = data.mobilePlayerInfo;
		if (
			subscription &&
			record(info) &&
			info.code === subscription.code &&
			info.askingForHost === true &&
			target?.getClient(to)
		) {
			subscription.host = to;
			this.io.to(to).emit('signal', {
				from: socket.id,
				data: { mobilePlayerInfo: { code: subscription.code, askingForHost: true } },
			});
		}
		return true;
	}

	publish(socket: Socket, lobby: VoiceLobby | undefined, to: string, data: unknown): boolean {
		if (!to.endsWith(suffix)) return false;
		if (!lobby || to !== lobby.code + suffix || !record(data)) return true;
		const clients = this.subscribers.get(lobby.code);
		if (!clients) return true;
		if (record(data.mobileHostInfo)) {
			const info = {
				isHostingMobile: data.mobileHostInfo.isHostingMobile === true,
				isGameHost: lobby.isHost(socket.id),
			};
			if (info.isHostingMobile)
				for (const id of clients.keys())
					this.io.to(id).emit('signal', { from: socket.id, data: { mobileHostInfo: info } });
			return true;
		}
		const frame = decodeMobileFrame(data, lobby.code);
		if (!frame) return true;
		const { players } = frame.gameState;
		for (const [id, subscriber] of clients) {
			if (subscriber.host !== socket.id) continue;
			if (
				subscriber.name &&
				!players.some((player) => normalizedName(player.name) === subscriber.name && !player.disconnected)
			)
				continue;
			this.io.to(id).emit('signal', { from: socket.id, data: frame });
		}
		return true;
	}
}
