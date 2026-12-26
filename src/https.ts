/** Rejects ambiguous TLS configuration before opening a listener. */
export function parseHttps(value?: string): boolean {
	switch (value?.trim().toLowerCase()) {
		case undefined:
		case '':
		case 'false':
		case '0':
		case 'no':
		case 'off':
			return false;
		case 'true':
		case '1':
		case 'yes':
		case 'on':
			return true;
		default:
			throw new Error('HTTPS must be a boolean flag');
	}
}
