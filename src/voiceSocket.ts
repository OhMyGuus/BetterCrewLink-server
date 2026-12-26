import type { Server, Socket } from 'socket.io';
import type { ClientEvents, ServerEvents } from './protocol/events';
export type VoiceServer = Server<ClientEvents, ServerEvents>;
export type VoiceSocket = Socket<ClientEvents, ServerEvents>;
