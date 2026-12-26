const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseHttps } = require('../dist/https');
test('TLS configuration distinguishes explicit false from enabled and invalid flags', () => {
	for (const value of [undefined, '', '0', ' false ', 'NO', 'off']) assert.equal(parseHttps(value), false);
	for (const value of ['true', '1', ' YES', 'On']) assert.equal(parseHttps(value), true);
	assert.throws(() => parseHttps('maybe'), /HTTPS/);
});
