const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const express = require('express');
const { LobbyDirectory } = require('../dist/lobbyDirectory');
const { registerDirectoryRoutes } = require('../dist/directoryRoutes');

async function serve(t) {
	const app = express();
	app.set('views', path.join(__dirname, '../views'));
	app.set('view engine', 'pug');
	const directory = new LobbyDirectory({ to: () => ({ emit() {} }) });
	registerDirectoryRoutes(app, directory, () => ({ connectionCount: 0, lobbiesCount: 0 }));
	const http = await new Promise((resolve) => {
		const s = app.listen(0, '127.0.0.1', () => resolve(s));
	});
	t.after(() => new Promise((resolve) => http.close(resolve)));
	return { directory, get: (route) => fetch('http://127.0.0.1:' + http.address().port + route) };
}

test('the mobile page checks availability again before displaying a game code', async (t) => {
	const { directory, get } = await serve(t);
	const listing = {
		title: '<b>Host</b>',
		gameState: 0,
		isPublic: true,
		mobileHost: true,
		max_players: 15,
		current_players: 14,
	};
	directory.publish('ABCDEF', listing);
	directory.publish('HIDDEN', { ...listing, mobileHost: false, title: 'desktop' });
	assert.equal((await (await get('/lobbies')).json()).length, 2);
	assert.equal((await (await get('/lobbies?mobile=1')).json()).length, 1);
	const html = await (await get('/mobile')).text();
	assert.match(html, /&lt;b&gt;Host/);
	assert.doesNotMatch(html, /ABCDEF|HIDDEN|desktop/);
	const active = await get('/mobile/0');
	assert.equal(active.headers.get('cache-control'), 'no-store');
	assert.match(await active.text(), /ABCDEF/);
	for (const change of [{ current_players: 15 }, { gameState: 1 }, { mobileHost: false }, { isPublic: false }]) {
		directory.publish('ABCDEF', { ...listing, ...change });
		const response = await get('/mobile/0');
		assert.equal(response.status, 404);
		assert.doesNotMatch(await response.text(), /ABCDEF/);
	}
});

test('server links preserve TLS and ports without accepting credentials or URL paths', async (t) => {
	const { get } = await serve(t);
	const page = async (value) => (await get('/?server=' + encodeURIComponent(value))).text();
	const valid = await page('https://voice.example.org:9736');
	assert.ok(valid.includes('bettercrewlink://open?server=https%3A%2F%2Fvoice.example.org%3A9736'));
	assert.ok(valid.includes('https://web.bettercrewl.ink/?server=https%3A%2F%2Fvoice.example.org%3A9736'));
	for (const invalid of [
		'http://example.org',
		'https://user@host.test',
		'https://example.org/path',
		'https://host:99999',
	]) {
		assert.doesNotMatch(await page(invalid), /bettercrewlink:\/\//);
	}
});
