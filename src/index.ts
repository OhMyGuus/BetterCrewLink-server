import dotenv from 'dotenv';
dotenv.config();
import express from 'express';
import { Server } from 'http';
import { Server as HttpsServer } from 'https';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createSignalingServer } from './signaling';
import { registerDirectoryRoutes } from './directoryRoutes';
import Tracer from 'tracer';
import morgan from 'morgan';
import peerConfig from './peerConfig';
import { startRelayPool } from './relayPool';
import { parseHttps } from './https';

const httpsEnabled = parseHttps(process.env.HTTPS);

const port = process.env.PORT || (httpsEnabled ? '443' : '9736');

const sslCertificatePath = process.env.SSLPATH || process.cwd();

const logger = Tracer.colorConsole({
	format: '{{timestamp}} <{{title}}> {{message}}',
});

const app = express();
let server: HttpsServer | Server;
if (httpsEnabled) {
	server = new HttpsServer(
		{
			key: readFileSync(join(sslCertificatePath, 'privkey.pem')),
			cert: readFileSync(join(sslCertificatePath, 'fullchain.pem')),
		},
		app
	);
} else {
	server = new Server(app);
}

const hostname = process.env.HOSTNAME;
if (!hostname && peerConfig.integratedRelay.enabled) {
	logger.error('You must set the HOSTNAME environment variable to use the TURN server.');
	process.exit(1);
}

async function start() {
	const relay = peerConfig.integratedRelay.enabled
		? await startRelayPool(peerConfig.integratedRelay, hostname!)
		: undefined;
	if (relay) server.once('close', () => void relay.stop());
	const { forceRelayOnly, relayPacketTimeMs, iceServers } = peerConfig;
	const service = createSignalingServer(server, { forceRelayOnly, relayPacketTimeMs, iceServers }, relay);
	registerDirectoryRoutes(app, service.directory, () => counts(service));
	app.get('/health', (req, res) => {
		res.json({
			uptime: process.uptime(),
			...counts(service),
			address: req.protocol + '://' + req.hostname,
			name: process.env.NAME,
		});
	});
	server.listen(port, () => logger.info('BetterCrewLink Server started on port %s', port));
}

app.disable('x-powered-by');
const trustedProxies = process.env.TRUSTED_PROXIES?.trim();
if (trustedProxies) app.set('trust proxy', trustedProxies);
app.use((_req, res, next) => {
	res.set({
		'X-Content-Type-Options': 'nosniff',
		'Referrer-Policy': 'no-referrer',
		'Content-Security-Policy':
			"default-src 'none'; style-src 'self'; img-src 'self' https://github.com https://raw.githubusercontent.com; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
	});
	next();
});
app.set('views', join(__dirname, '../views'));
app.use('/public', express.static(join(__dirname, '../public')));
app.set('view engine', 'pug');
app.use(morgan('combined'));

function counts(signaling: ReturnType<typeof createSignalingServer>) {
	return { connectionCount: signaling.io.sockets.sockets.size, lobbiesCount: signaling.lobbyCount };
}

void start().catch((error: Error) => {
	logger.error('Failed to start server: %s', error.message);
	process.exitCode = 1;
});
