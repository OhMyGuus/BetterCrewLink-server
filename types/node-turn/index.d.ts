declare module "node-turn" {

    interface TurnCredentials {
        [username: string]: string;
    }

    type DebugLevel = 'OFF' | 'FATAL' | 'ERROR' | 'WARN' | 'INFO' | 'DEBUG' | 'TRACE' | 'ALL';

    interface TurnOptions {
        listeningPort?: number;
        listeningIps?: string[];
        relayIps?: string[]
        externalIps?: string | Record<string, string> | null;
        minPort?: number;
        maxPort?: number;
        authMech?: 'short-term' | 'long-term' | 'none';
        credentials?: TurnCredentials
        realm?: string;
        debugLevel?: DebugLevel;
        debug?: (debugLevel: DebugLevel, message: string) => void
    }

    interface Allocation {
        channelBindings: Record<number, { address: string; port: number }>;
        permissions: Record<string, number>;
        sockets: import('node:dgram').Socket[];
        timer: NodeJS.Timeout;
        lifetime: number;
        transactionID: string;
        user: { username: string };
        update(seconds?: number): void;
    }

    type AllocateListener = (message: {
        transport: { get5Tuple(): string };
        allocation?: Allocation;
        user: { username: string };
        transactionID: string;
    }, reply: {
        addAttribute(name: string, value?: unknown): void;
        resolve(): void;
        reject(code: number, reason: string): void;
        discard(): void;
    }) => void;

    namespace Turn {
        interface ChannelBinding {
            allocation: Allocation;
            transport: { socket: import('node:dgram').Socket; src: { address: string; port: number }; get5Tuple(): string };
            getAttribute(name: 'channel-number'): number;
        }
    }

    class Turn {
        debug(level: DebugLevel, message: string): void;
        prependListener(event: 'channel_bind', handler: (message: Turn.ChannelBinding, reply: { addAttribute(name: string): void; resolve(): void }) => void): this;
        listeners(event: 'allocate'): AllocateListener[];
        off(event: 'allocate', handler: AllocateListener): this;
        on(event: 'allocate', handler: AllocateListener): this;
        allocations: Record<string, Allocation>;
        readonly defaultAllocatetLifetime: number;
        readonly maxAllocateLifetime: number;
        defaultLifetime: number;
        maxAllocateTimeout: number;
        readonly network: { sockets: import('node:dgram').Socket[] };
        constructor (options: TurnOptions);

        /**
         * Start the server.
         */
        start (): void;

        /**
         * Stop the server.
         */
        stop (): void;

        /**
         * Add a user to credential mechanism.
         * 
         * @param username
         * @param password
         */
        addUser (username: string, password: string): void;

        /**
         * Remove a user from credential mechanism.
         * 
         * @param username
         */
        removeUser (username: string): void;
    }

    export = Turn;
}

declare module 'node-turn/lib/address' {
    class Address {
        constructor(address: string, port: number);
        readonly address: string;
        readonly port: number;
    }
    export = Address;
}
