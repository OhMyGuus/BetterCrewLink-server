import { Server as HttpServer } from 'http';
import { Server as HttpsServer } from 'https';
import { Server } from 'socket.io';
import type { VoiceServer, VoiceSocket } from './voiceSocket';
import { type ClientEvents, type PeerConfig, type ServerEvents, signalingVersion } from './protocol/events';
import { protocolVersion } from './protocol/mobileFrame';
import { isPeerSignal } from './protocol/peerSignal';
import { ICEServer } from './ICEServer';
import { LobbyDirectory } from './lobbyDirectory';

import { VoiceLobby } from './voiceLobby';
import { MobileSessions } from './mobileSessions';

export function createSignalingServer(
	server: HttpServer | HttpsServer,
	config: PeerConfig,
	relay?: { acquire(): { server: ICEServer; release(): void } }
) {
	const io = new Server<ClientEvents, ServerEvents>(server, { allowEIO3: true });
	const directory = new LobbyDirectory(io);
	const lobbies = new Map<string, VoiceLobby>();
	const mobile = new MobileSessions(io);
	io.on('connection', (socket) => {
		if (socket.handshake.auth?.capabilitiesOnly === true) {
			socket.once('voice_capabilities', (reply) => {
				if (typeof reply === 'function') reply({ signaling: signalingVersion, mobileFrame: protocolVersion });
			});
			return;
		}
		const lease = relay?.acquire();
		if (lease) socket.once('disconnect', lease.release);
		socket.emit('clientPeerConfig', {
			forceRelayOnly: config.forceRelayOnly,
			relayPacketTimeMs: config.relayPacketTimeMs,
			iceServers: lease ? [...config.iceServers, lease.server] : config.iceServers,
		});
		directory.attach(socket);
		attachVoice(socket, io, lobbies, directory, mobile);
	});
	return {
		io,
		directory,
		get lobbyCount() {
			return lobbies.size;
		},
	};
}

function attachVoice(
	socket: VoiceSocket,
	io: VoiceServer,
	lobbies: Map<string, VoiceLobby>,
	directory: LobbyDirectory,
	mobile: MobileSessions
): void {
	let lobby: VoiceLobby | undefined;
	let subscription: ReturnType<MobileSessions['subscribe']>;

	function leave(): void {
		mobile.unsubscribe(socket, subscription);
		subscription = undefined;
		if (!lobby) return;
		lobby.leave(socket);
		if (!lobby.size) lobbies.delete(lobby.code);
		lobby = undefined;
	}

	socket.on('join', (code: string, playerId: number, clientId: number, hostOrUsername: boolean | string = false) => {
		if (typeof code !== 'string' || !code || !Number.isInteger(playerId) || !Number.isInteger(clientId))
			return socket.disconnect();
		if (code.endsWith('_mobile')) {
			leave();
			subscription = mobile.subscribe(socket, code, hostOrUsername);
			return;
		}
		if ((lobby && lobby.code !== code) || (subscription && subscription.code !== code)) leave();
		lobby = lobbies.get(code);
		if (!lobby) {
			lobby = new VoiceLobby(code, io, directory);
			lobbies.set(code, lobby);
		}
		lobby.join(socket, { playerId, clientId }, hostOrUsername === true && !subscription);
	});

	socket.on('id', (playerId: number, clientId: number) => {
		if (!Number.isInteger(playerId) || !Number.isInteger(clientId)) return socket.disconnect();
		lobby?.update(socket, { playerId, clientId });
	});
	socket.on('setHost', (target: string, clientId: number) => {
		if (!subscription && lobby && target === lobby.code && lobby.getClient(socket.id)?.clientId === clientId)
			lobby.claim(socket);
	});
	socket.on('leave', leave);
	socket.on('disconnecting', leave);

	socket.on('VAD', (activity: boolean) => {
		const client = lobby?.getClient(socket.id);
		if (lobby && client && typeof activity === 'boolean')
			socket.to(lobby.room).emit('VAD', { activity, client, socketId: socket.id });
	});

	socket.on('lobby', (target, listing) => {
		if (subscription || !lobby || lobby.code !== target || !lobby.canPublish(socket) || !listing) return;
		if (!lobby.isHost(socket.id)) lobby.claim(socket);
		directory.publish(target, listing);
	});
	socket.on('remove_lobby', (target: string) => {
		if (lobby && target === lobby.code && lobby.isHost(socket.id)) directory.remove(target);
	});

	socket.on('signal', (signal) => {
		if (!signal?.data || typeof signal.to !== 'string' || !signal.to) return;
		const { to, data } = signal;
		if (mobile.request(socket, subscription, subscription && lobbies.get(subscription.code), to, data)) return;
		if (mobile.publish(socket, lobby, to, data)) return;
		const client = lobby?.getClient(socket.id);
		if (!client) return;
		if (lobby?.getClient(to)) {
			if (isPeerSignal(data)) io.to(to).emit('signal', { data, from: socket.id, client });
			return;
		}
		if (!/^[a-z0-9]{9}$/i.test(to) || typeof data !== 'object' || !('overlayState' in data)) return;
		const room = lobbies.get(to)?.room;
		if (!room) return;
		const overlay = Object.fromEntries(
			['overlayState', 'otherTalking', 'otherDead', 'localTalking', 'localIsAlive', 'mod', 'oldMeetingHud']
				.filter((key) => Object.hasOwn(data, key))
				.map((key) => [key, Reflect.get(data, key)])
		);
		io.to(room).emit('signal', { data: overlay, from: socket.id, client });
	});
}
