import type { Express } from 'express';
import { canJoin, LobbyDirectory } from './lobbyDirectory';

function links(value: unknown) {
	if (typeof value !== 'string' || !/^https:\/\/[a-z0-9.-]+(?::\d+)?\/?$/i.test(value)) return;
	let target: URL;
	try {
		target = new URL(value);
	} catch {
		return;
	}
	if (target.hostname === 'discord.gg' || target.hostname.endsWith('.') || target.port === '0') return;
	const server = encodeURIComponent(target.origin);
	return {
		target: target.origin,
		desktop: 'bettercrewlink://open?server=' + server,
		web: 'https://web.bettercrewl.ink/?server=' + server,
	};
}

export function registerDirectoryRoutes(
	app: Express,
	directory: LobbyDirectory,
	counts: () => { connectionCount: number; lobbiesCount: number }
) {
	app.get('/', (req, res) => {
		res.set('Referrer-Policy', 'no-referrer');
		const address = req.protocol + '://' + req.get('host');
		res.render('index', { ...counts(), address, links: links(req.query.server ?? address) });
	});
	app.get('/lobbies', (req, res) => {
		res.set('Cache-Control', 'no-store').json(directory.list(req.query.mobile === '1'));
	});
	app.get(['/mobile', '/mobile/:id'], (req, res) => {
		const id = req.params.id;
		const code = typeof id === 'string' && /^\d+$/.test(id) ? directory.mobileCode(Number(id)) : undefined;
		res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' });
		res.status(id && !code ? 404 : 200).render('mobile', {
			code,
			unavailable: !!id && !code,
			lobbies: directory.list(true).map((lobby) => ({ ...lobby, joinable: canJoin(lobby) })),
		});
	});
}
