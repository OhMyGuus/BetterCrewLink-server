import type { VoiceServer as Server, VoiceSocket as Socket } from './voiceSocket';
import type { Listing } from './protocol/events';
import { PublicLobby } from './interfaces/publicLobby';
import { GameState } from './interfaces/gameState';

const browserRoom = 'lobbybrowser';

function text(value: unknown, limit: number): string {
	return typeof value === 'string' ? value.slice(0, limit) : '';
}

export class LobbyDirectory {
	private nextId = 0;
	private readonly listings = new Map<string, PublicLobby>();
	private readonly codes = new Map<number, string>();

	constructor(private readonly io: Server) {}

	list(mobileOnly = false): PublicLobby[] {
		const all = Array.from(this.listings.values());
		return mobileOnly ? all.filter((lobby) => lobby.mobileHost === true) : all;
	}

	mobileCode(id: number): string | undefined {
		const code = this.codes.get(id);
		const lobby = code && this.listings.get(code);
		if (!lobby || lobby.mobileHost !== true || !canJoin(lobby)) return;
		return code;
	}

	attach(socket: Socket): void {
		socket.on('join_mobile_lobby', (id: number, reply: (status: number, message: string) => void) => {
			if (typeof reply !== 'function') return;
			const code = this.mobileCode(id);
			if (!code) return reply(1, 'Lobby unavailable');
			reply(0, code);
		});
		socket.on('lobbybrowser', (open: boolean) => {
			if (!open) {
				socket.leave(browserRoom);
				return;
			}
			socket.join(browserRoom);
			socket.emit('new_lobbies', this.list());
		});
		socket.on(
			'join_lobby',
			(id: number, reply: (status: number, message: string, server?: string, lobby?: PublicLobby) => void) => {
				if (typeof reply !== 'function') return;
				const code = this.codes.get(id);
				if (code === undefined) return reply(1, 'Lobby not found :C');
				const lobby = this.listings.get(code);
				if (!lobby) return reply(1, 'Lobby not found :C');
				if (!canJoin(lobby)) return reply(1, 'Lobby unavailable or full');
				reply(0, code, lobby.server, lobby);
			}
		);
	}

	remove(code: string): void {
		const lobby = this.listings.get(code);
		if (!lobby) return;
		this.listings.delete(code);
		this.codes.delete(lobby.id);
		this.io.to(browserRoom).emit('remove_lobby', lobby.id);
	}

	publish(code: string, input: Omit<Listing, 'stateTime'>): void {
		if (!input || typeof input !== 'object') return;
		if (input.isPublic !== true && input.isPublic2 !== true) return this.remove(code);
		const old = this.listings.get(code);
		const samePhase = old && (old.gameState === GameState.LOBBY) === (input.gameState === GameState.LOBBY);
		const lobby: PublicLobby = {
			id: old?.id ?? this.nextId++,
			title: text(input.title ?? 'ERROR', 20),
			host: text(input.host, 10),
			current_players: playerCount(input.current_players),
			max_players: playerCount(input.max_players),
			language: text(input.language, 5),
			mods: text(input.mods, 20).toUpperCase(),
			isPublic: true,
			mobileHost: input.mobileHost === true,
			server: text(input.server, 255),
			gameState: input.gameState,
			stateTime: samePhase ? old.stateTime : Date.now(),
		};
		this.codes.set(lobby.id, code);
		this.listings.set(code, lobby);
		this.io.to(browserRoom).emit('update_lobby', lobby);
	}
}

function playerCount(value: number): number {
	return Number.isSafeInteger(value) && value > 0 ? value : 0;
}

export function canJoin(lobby: PublicLobby): boolean {
	return lobby.gameState === GameState.LOBBY && (!lobby.max_players || lobby.current_players < lobby.max_players);
}
