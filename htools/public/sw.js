const CACHE_NAME = 'htools-shell-v47';
const APP_SHELL = [
	'/',
	'/index.html',
	'/styles.css',
	'/app.js?v=40',
	'/terminalIme.js?v=40',
	'/vsshWorkspace.js',
	'/sqlAutocomplete.js',
	'/manifest.webmanifest',
	'/favicon.ico',
	'/icons/vshoon-logo.svg',
	'/icons/vshoon-logo.png',
	'/icons/icon-32.png',
	'/icons/icon-180.png',
	'/icons/icon-192.png',
	'/icons/icon-512.png',
	'/icons/vsmm.svg',
	'/icons/vssh.svg',
	'/icons/dbconn.svg',
	'/vendor/ghostty/ghostty-web.js?v=0.4.0',
	'/vendor/xterm/xterm.css',
	'/vendor/xterm/xterm.js',
	'/vendor/xterm/addon-fit.js',
	'/vendor/blocknote/vsmm-blocknote.css',
	'/vendor/blocknote/vsmm-blocknote.js'
];

self.addEventListener('install', event => {
	event.waitUntil(
		caches.open(CACHE_NAME)
			.then(cache => cache.addAll(APP_SHELL))
			.then(() => self.skipWaiting())
	);
});

self.addEventListener('activate', event => {
	event.waitUntil(
		caches.keys().then(keys =>
			Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))
		).then(() => self.clients.claim())
	);
});

self.addEventListener('fetch', event => {
	const req = event.request;
	if (req.method !== 'GET') return;
	const url = new URL(req.url);
	if (url.origin !== self.location.origin) return;
	if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/ws/')) return;

	event.respondWith(
		fetch(req, { cache: 'no-store' })
			.then(response => {
				if (response.ok) {
					const clone = response.clone();
					caches.open(CACHE_NAME).then(cache => cache.put(req, clone)).catch(() => undefined);
				}
				return response;
			})
			.catch(() => caches.match(req).then(cached => cached || caches.match('/index.html')))
	);
});
