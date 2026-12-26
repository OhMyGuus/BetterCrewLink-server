import type { VoiceServer as Server, VoiceSocket as Socket } from './voiceSocket';
import type { Client } from './protocol/events';
import { LobbyDirectory } from './lobbyDirectory';

export class VoiceLobby {
	readonly room: string;
	private host?: string;
	private readonly members = new Map<string, Client>();

	constructor(
		readonly code: string,
		private readonly io: Server,
		private readonly directory: LobbyDirectory
	) {
		this.room = 'voice:' + code;
	}

	get size(): number {
		return this.members.size;
	}
	getClient(id: string) {
		return this.members.get(id);
	}
	isHost(id: string): boolean {
		return this.host === id;
	}

	private roster(except: string): Record<string, Client> {
		const clients: Record<string, Client> = {};
		for (const [id, client] of this.members) if (id !== except) clients[id] = client;
		return clients;
	}

	join(socket: Socket, client: Client, isHost: boolean): void {
		const fresh = !this.members.has(socket.id);
		if (fresh) {
			this.members.set(socket.id, client);
			socket.join(this.room);
		} else this.update(socket, client);
		socket.emit('setClients', this.roster(socket.id));
		if (isHost) this.claim(socket);
		else if (this.host) socket.emit('setHost', this.members.get(this.host)?.clientId ?? -1);
		if (fresh) socket.to(this.room).emit('join', socket.id, client);
	}

	update(socket: Socket, client: Client): void {
		const old = this.members.get(socket.id);
		if (!old || (old.playerId === client.playerId && old.clientId === client.clientId)) return;
		this.members.set(socket.id, client);
		socket.to(this.room).emit('setClient', socket.id, client);
		if (this.isHost(socket.id) && old.clientId !== client.clientId) this.claim(socket);
	}

	claim(socket: Socket): void {
		const client = this.members.get(socket.id);
		if (!client) return;
		if (this.host && !this.isHost(socket.id)) this.directory.remove(this.code);
		this.host = socket.id;
		socket.to(this.room).emit('setHost', client.clientId);
	}

	leave(socket: Socket): void {
		socket.leave(this.room);
		this.members.delete(socket.id);
		if (this.isHost(socket.id)) {
			this.directory.remove(this.code);
			this.host = undefined;
			this.io.to(this.room).emit('setHost', -1);
		}
		for (const id of this.members.keys()) this.io.to(id).emit('setClients', this.roster(id));
	}

	canPublish(socket: Socket): boolean {
		return this.isHost(socket.id) || (!this.host && this.members.has(socket.id));
	}
}
