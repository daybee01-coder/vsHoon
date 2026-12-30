import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { parseCookies, SessionManager } from './auth.mjs';
import { ensureStorageDirs, htoolsRoot, loadConfig } from './config.mjs';
import { convertTemplate, markdownToHtml } from './converter.mjs';
import { CryptoVault } from './cryptoVault.mjs';
import { DbconnService } from './dbconnService.mjs';
import { SqlStore } from './sqlStore.mjs';
import { maxImageBytes, readImage, saveImage } from './vsmmImages.mjs';
import { renderMarkdownHtml, VsmmStore } from './vsmmStore.mjs';
import { VsshService } from './vsshService.mjs';

const MIME_TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'application/javascript; charset=utf-8',
	'.mjs': 'application/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.webmanifest': 'application/manifest+json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
	'.woff2': 'font/woff2'
};

function decodeJwtPayload(token) {
	if (typeof token !== 'string') return null;
	const parts = token.split('.');
	if (parts.length !== 3 || !parts[1]) return null;
	try {
		const json = Buffer.from(parts[1], 'base64url').toString('utf8');
		const parsed = JSON.parse(json);
		return parsed && typeof parsed === 'object' ? parsed : null;
	} catch {
		return null;
	}
}

function extractCloudflareAccessSession(req, config) {
	if (!config.cfAccessBypass) return null;
	const headerEmail = typeof req.headers['cf-access-authenticated-user-email'] === 'string'
		? req.headers['cf-access-authenticated-user-email'].trim()
		: '';
	const headerJwt = typeof req.headers['cf-access-jwt-assertion'] === 'string'
		? req.headers['cf-access-jwt-assertion'].trim()
		: '';
	const cookies = parseCookies(req.headers.cookie);
	const cookieJwt = typeof cookies.CF_Authorization === 'string' ? cookies.CF_Authorization.trim() : '';

	const jwtRaw = headerJwt || cookieJwt;
	let jwtPayload = null;
	if (jwtRaw) {
		jwtPayload = decodeJwtPayload(jwtRaw);
		if (!jwtPayload) return null;
		if (typeof jwtPayload.exp === 'number' && jwtPayload.exp * 1000 <= Date.now()) {
			return null;
		}
	}

	const email = headerEmail
		|| (typeof jwtPayload?.email === 'string' ? jwtPayload.email.trim() : '')
		|| (typeof jwtPayload?.sub === 'string' ? jwtPayload.sub.trim() : '');

	if (!email && !jwtPayload) {
		return null;
	}

	if (Array.isArray(config.cfAccessAllowedEmails) && config.cfAccessAllowedEmails.length > 0) {
		if (!email || !config.cfAccessAllowedEmails.includes(email.toLowerCase())) {
			return null;
		}
	}

	return { email: email || 'cloudflare-access' };
}

function isLoopbackAddress(remoteAddress) {
	if (!remoteAddress) return false;
	return remoteAddress === '127.0.0.1'
		|| remoteAddress === '::1'
		|| remoteAddress === '::ffff:127.0.0.1';
}

async function readJsonBody(req, maxBytes = 10 * 1024 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBytes) {
			const err = new Error('요청 본문이 너무 큽니다.');
			err.statusCode = 413;
			throw err;
		}
		chunks.push(chunk);
	}
	if (chunks.length === 0) return {};
	const text = Buffer.concat(chunks).toString('utf8').trim();
	if (!text) return {};
	try {
		return JSON.parse(text);
	} catch {
		const err = new Error('유효하지 않은 JSON 본문입니다.');
		err.statusCode = 400;
		throw err;
	}
}

async function readRawBody(req, maxBytes = 50 * 1024 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBytes) {
			const err = new Error('업로드 파일 크기가 제한(50MB)을 초과했습니다.');
			err.statusCode = 413;
			throw err;
		}
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
	const body = JSON.stringify(payload);
	res.writeHead(statusCode, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store',
		...extraHeaders
	});
	res.end(body);
}

function sendError(res, error) {
	const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 400;
	const payload = {
		error: error instanceof Error ? error.message : String(error)
	};
	if (error?.currentRev) {
		payload.currentRev = error.currentRev;
	}
	sendJson(res, statusCode, payload);
}

function serveStaticFile(res, filePath, config, cacheControl = 'no-store, no-cache, must-revalidate, max-age=0') {
	const ext = extname(filePath).toLowerCase();
	const contentType = MIME_TYPES[ext] || 'application/octet-stream';
	const headers = {
		'Content-Type': contentType,
		'Cache-Control': cacheControl,
		'CDN-Cache-Control': 'no-store',
		'Cloudflare-CDN-Cache-Control': 'no-store'
	};
	if (config.allowFrameAncestors) {
		headers['Content-Security-Policy'] = `frame-ancestors ${config.allowFrameAncestors}`;
	}
	const data = readFileSync(filePath);
	res.writeHead(200, headers);
	res.end(data);
}

export function createHtoolsServer(options = {}) {
	const config = options.config ?? loadConfig(options.configPath);
	if (!config.sqlDir) {
		config.sqlDir = join(config.blobDir, 'sql');
	}
	ensureStorageDirs(config);

	const vault = new CryptoVault(config.vaultDir);
	const sessions = new SessionManager(config.sessionTtlHours);
	const vsmm = new VsmmStore(config.vsmmDir);
	const sqlStore = new SqlStore(config.sqlDir);
	const vssh = new VsshService(vault);
	const dbconn = new DbconnService(vault, config.dbDefaultMaxRows);

	// Optional headless auto-initialize if HTOOLS_MASTER_PASSWORD env is explicitly configured.
	let cachedUnlockKey = null;
	if (config.masterPasswordEnv) {
		if (!vault.isInitialized()) {
			const initRes = vault.initialize(config.masterPasswordEnv);
			cachedUnlockKey = initRes.key;
		} else {
			try {
				cachedUnlockKey = vault.unlock(config.masterPasswordEnv);
			} catch {
				// Ignore mismatch; user can unlock via master password
			}
		}
	}
	if (!cachedUnlockKey && config.cfAccessBypass && vault.isInitialized()) {
		cachedUnlockKey = vault.readAutoUnlockKey();
	}
	if (cachedUnlockKey && config.cfAccessBypass) {
		vault.saveAutoUnlockKey(cachedUnlockKey);
	}

	const publicDir = resolve(htoolsRoot, 'public');
	const terminalAssets = new Map([
		['/vendor/ghostty/ghostty-web.js', resolve(htoolsRoot, 'node_modules/ghostty-web/dist/ghostty-web.js')],
		['/vendor/xterm/xterm.js', resolve(htoolsRoot, 'node_modules/@xterm/xterm/lib/xterm.js')],
		['/vendor/xterm/xterm.css', resolve(htoolsRoot, 'node_modules/@xterm/xterm/css/xterm.css')],
		['/vendor/xterm/addon-fit.js', resolve(htoolsRoot, 'node_modules/@xterm/addon-fit/lib/addon-fit.js')]
	]);

	function resolveSessionOrCloudflare(req, res = null) {
		const existing = sessions.getFromRequest(req);
		if (existing) return { session: existing, cfUser: null };
		const cfUser = extractCloudflareAccessSession(req, config);
		if (cfUser && vault.isInitialized()) {
			const key = cachedUnlockKey || vault.readAutoUnlockKey();
			if (key && vault.verifyKey(key)) {
				cachedUnlockKey = key;
				const token = sessions.create(key);
				const created = sessions.get(token);
				if (res && !res.headersSent) {
					res.setHeader('Set-Cookie', sessions.buildSetCookieHeader(token));
				}
				return { session: created, cfUser };
			}
		}
		return { session: null, cfUser };
	}

	function requireUnlockedSession(req, res = null) {
		const { session } = resolveSessionOrCloudflare(req, res);
		if (!session) {
			const err = new Error('인증이 필요합니다. 마스터 암호로 잠금을 해제하세요.');
			err.statusCode = 401;
			throw err;
		}
		return session;
	}

	function requireVsmmAccess(req, res = null) {
		const { session } = resolveSessionOrCloudflare(req, res);
		if (session) return { mode: 'session', session };

		const tokenHeader = req.headers['x-htools-token'];
		if (typeof tokenHeader === 'string' && vault.verifySyncToken(tokenHeader.trim())) {
			return { mode: 'sync-token' };
		}
		const authHeader = req.headers.authorization;
		if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
			const candidate = authHeader.slice(7).trim();
			if (vault.verifySyncToken(candidate)) {
				return { mode: 'sync-token' };
			}
		}

		if (config.allowLocalVsmmSyncWithoutToken && isLoopbackAddress(req.socket?.remoteAddress)) {
			return { mode: 'local' };
		}

		const err = new Error('VSMM API 인증이 필요합니다. Htools에 로그인하거나 API 토큰을 설정하세요.');
		err.statusCode = 401;
		throw err;
	}

	const useTls = Boolean(config.tlsCert && config.tlsKey && existsSync(config.tlsCert) && existsSync(config.tlsKey));
	const requestHandler = async (req, res) => {
		// Permissive CORS for vs Hoon webviews & local cross-origin PWA clients.
		const origin = req.headers.origin;
		if (origin) {
			res.setHeader('Access-Control-Allow-Origin', origin);
			res.setHeader('Vary', 'Origin');
			res.setHeader('Access-Control-Allow-Credentials', 'true');
			res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Htools-Token, X-Htools-Session');
			res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
		}
		if (req.method === 'OPTIONS') {
			res.writeHead(204);
			res.end();
			return;
		}

		let url;
		try {
			url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		} catch {
			sendJson(res, 400, { error: '잘못된 URL 요청입니다.' });
			return;
		}

		const pathname = url.pathname;

		try {
			// ── Health & Auth ──────────────────────────────────────────────
			if (req.method === 'GET' && pathname === '/api/health') {
				sendJson(res, 200, {
					ok: true,
					name: 'Htools',
					port: config.port,
					initialized: vault.isInitialized(),
					blobDir: config.blobDir,
					vsmmDir: config.vsmmDir,
					sqlDir: config.sqlDir,
					vaultDir: config.vaultDir
				});
				return;
			}

			if (req.method === 'GET' && pathname === '/api/agent/download') {
				requireUnlockedSession(req, res);
				const bundledPath = resolve(htoolsRoot, 'agent', 'dist', 'htools-agent.cjs');
				const fallbackPath = resolve(htoolsRoot, 'agent', 'wsl-bridge.mjs');
				const useBundled = existsSync(bundledPath);
				const agentPath = useBundled ? bundledPath : fallbackPath;
				const downloadName = useBundled ? 'htools-agent.cjs' : 'htools-agent.mjs';
				const data = readFileSync(agentPath);
				res.writeHead(200, {
					'Content-Type': 'text/javascript; charset=utf-8',
					'Content-Disposition': `attachment; filename="${downloadName}"`,
					'Content-Length': String(data.length),
					'Cache-Control': 'no-store'
				});
				res.end(data);
				return;
			}

			if (req.method === 'GET' && pathname === '/api/auth/status') {
				const { session, cfUser } = resolveSessionOrCloudflare(req, res);
				sendJson(res, 200, {
					initialized: vault.isInitialized(),
					unlocked: Boolean(session),
					cfAccessAuthenticated: Boolean(cfUser),
					cfAccessEmail: cfUser?.email || null,
					port: config.port,
					blobDir: config.blobDir,
					vsmmDir: config.vsmmDir
				});
				return;
			}

			if (req.method === 'POST' && pathname === '/api/auth/setup') {
				const body = await readJsonBody(req);
				const { key, syncToken } = vault.initialize(body.masterPassword);
				cachedUnlockKey = key;
				if (config.cfAccessBypass) vault.saveAutoUnlockKey(key);
				const token = sessions.create(key);
				sendJson(res, 200, { ok: true, unlocked: true, sessionToken: token, syncToken }, {
					'Set-Cookie': sessions.buildSetCookieHeader(token)
				});
				return;
			}

			if (req.method === 'POST' && pathname === '/api/auth/unlock') {
				const body = await readJsonBody(req);
				const key = vault.unlock(body.masterPassword);
				cachedUnlockKey = key;
				if (config.cfAccessBypass) vault.saveAutoUnlockKey(key);
				const token = sessions.create(key);
				sendJson(res, 200, { ok: true, unlocked: true, sessionToken: token }, {
					'Set-Cookie': sessions.buildSetCookieHeader(token)
				});
				return;
			}

			if (req.method === 'POST' && pathname === '/api/auth/lock') {
				const session = sessions.getFromRequest(req);
				if (session) sessions.revoke(session.token);
				vssh.closeAllTerminals();
				sendJson(res, 200, { ok: true, unlocked: false }, {
					'Set-Cookie': sessions.buildSetCookieHeader('', true)
				});
				return;
			}

			if (req.method === 'GET' && pathname === '/api/auth/sync-token') {
				const session = requireUnlockedSession(req, res);
				sendJson(res, 200, { syncToken: vault.getSyncToken(session.key) });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/auth/sync-token/rotate') {
				const session = requireUnlockedSession(req, res);
				const syncToken = vault.rotateSyncToken(session.key);
				sendJson(res, 200, { syncToken });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/auth/change-password') {
				requireUnlockedSession(req, res);
				const body = await readJsonBody(req);
				const newKey = vault.changeMasterPassword(body.currentPassword, body.newPassword);
				cachedUnlockKey = newKey;
				if (config.cfAccessBypass) vault.saveAutoUnlockKey(newKey);
				sessions.replaceAllKeys(newKey);
				sendJson(res, 200, { ok: true });
				return;
			}

			// ── VSMM (Blob-backed notes & vs Hoon VSMM Sync) ──────────────
			if (pathname.startsWith('/api/vsmm/')) {
				requireVsmmAccess(req, res);

				if (pathname === '/api/vsmm/image' && req.method === 'PUT') {
					const { data } = await readJsonBody(req, Math.ceil(maxImageBytes / 3) * 4 + 1024);
					sendJson(res, 200, { url: await saveImage(config.vsmmDir, data) });
					return;
				}
				if (pathname === '/api/vsmm/image' && req.method === 'GET') {
					const data = await readImage(config.vsmmDir, url.searchParams.get('url'));
					sendJson(res, 200, { data }, { 'Cache-Control': 'no-store' });
					return;
				}

				if (req.method === 'GET' && pathname === '/api/vsmm/tree') {
					const by = url.searchParams.get('by') || 'name';
					const direction = url.searchParams.get('direction') || 'asc';
					const data = await vsmm.getTree({ by, direction });
					sendJson(res, 200, data);
					return;
				}
				if (req.method === 'GET' && pathname === '/api/vsmm/sync/manifest') {
					const data = await vsmm.getManifest();
					sendJson(res, 200, data);
					return;
				}
				if (pathname === '/api/vsmm/reminders') {
					if (req.method === 'GET') {
						sendJson(res, 200, await vsmm.getReminders());
						return;
					}
					if (req.method === 'PUT') {
						const { uid, dueAt, reminderId } = await readJsonBody(req, 1024);
						await vsmm.setReminder(uid, dueAt, reminderId);
						sendJson(res, 200, { dueAt });
						return;
					}
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/reminders/snooze') {
					const { uid, reminderId } = await readJsonBody(req, 1024);
					sendJson(res, 200, { snoozedUntil: await vsmm.snoozeReminder(uid, reminderId) });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/reminders/due') {
					sendJson(res, 200, { notifications: await vsmm.claimDueReminders() });
					return;
				}
				if (req.method === 'GET' && pathname === '/api/vsmm/note') {
					const id = url.searchParams.get('id') || '';
					const note = await vsmm.getNote(id);
					sendJson(res, 200, note);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes') {
					const body = await readJsonBody(req);
					const note = await vsmm.createNote(body);
					sendJson(res, 201, note);
					return;
				}
				if (req.method === 'PUT' && pathname === '/api/vsmm/note') {
					const body = await readJsonBody(req);
					const saved = await vsmm.saveNote(body);
					sendJson(res, 200, saved);
					return;
				}
				if (req.method === 'PUT' && pathname === '/api/vsmm/meta') {
					const body = await readJsonBody(req);
					const saved = await vsmm.saveMeta(body.meta ?? body);
					sendJson(res, 200, saved);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes/rename') {
					const body = await readJsonBody(req);
					const renamed = await vsmm.renameOrConvert(body);
					sendJson(res, 200, renamed);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes/move') {
					const body = await readJsonBody(req);
					const result = await vsmm.moveNotes(Array.isArray(body.ids) ? body.ids : [], body.targetParent ?? null);
					sendJson(res, 200, result);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes/favorite') {
					const body = await readJsonBody(req);
					const result = await vsmm.setFavorites(Array.isArray(body.ids) ? body.ids : [], Boolean(body.pinned));
					sendJson(res, 200, result);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes/favorite/move') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await vsmm.moveFavorite(body.id, body.beforeId ?? null));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes/delete') {
					const body = await readJsonBody(req);
					const result = await vsmm.deleteNotes(Array.isArray(body.ids) ? body.ids : [], body.includeSubtree !== false);
					sendJson(res, 200, result);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/preview') {
					const body = await readJsonBody(req);
					sendJson(res, 200, { html: renderMarkdownHtml(typeof body.markdown === 'string' ? body.markdown : '') });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/convert') {
					const body = await readJsonBody(req);
					const input = typeof body.input === 'string' ? body.input : '';
					const source = typeof body.source === 'string' ? body.source : 'md';
					const target = typeof body.target === 'string' ? body.target : 'html';
					const preserveAscii = Boolean(body.preserveAscii);
					const output = convertTemplate(input, source, target, { preserveAscii });
					const previewHtml = target === 'html' ? output : (target === 'md' ? markdownToHtml(output) : '');
					sendJson(res, 200, { output, previewHtml });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vsmm/notes/duplicate') {
					const body = await readJsonBody(req);
					const result = await vsmm.duplicateNotes(Array.isArray(body.ids) ? body.ids : [], body.targetParent);
					sendJson(res, 200, result);
					return;
				}
				sendJson(res, 404, { error: 'VSMM API 경로를 찾을 수 없습니다.' });
				return;
			}

			// ── VSsh (Encrypted sessions + SFTP) ──────────────────────────
			if (pathname.startsWith('/api/vssh/')) {
				const session = requireUnlockedSession(req, res);

				if (req.method === 'GET' && pathname === '/api/vssh/tree') {
					sendJson(res, 200, vssh.listTree(session.key));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/folders') {
					const body = await readJsonBody(req);
					sendJson(res, 201, vssh.addFolder(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname.startsWith('/api/vssh/folders/') && pathname.endsWith('/move')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/folders/'.length, -'/move'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, vssh.moveFolder(session.key, id, body.parentId ?? null));
					return;
				}
				if (req.method === 'PUT' && pathname.startsWith('/api/vssh/folders/')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/folders/'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, vssh.renameFolder(session.key, id, body.name));
					return;
				}
				if (req.method === 'DELETE' && pathname.startsWith('/api/vssh/folders/')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/folders/'.length));
					vssh.deleteFolder(session.key, id);
					sendJson(res, 200, { ok: true });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/sessions') {
					const body = await readJsonBody(req);
					sendJson(res, 201, vssh.saveSession(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname.startsWith('/api/vssh/sessions/') && pathname.endsWith('/move')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length, -'/move'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, vssh.moveSession(session.key, id, body.parentId ?? null));
					return;
				}
				if (req.method === 'POST' && pathname.startsWith('/api/vssh/sessions/') && pathname.endsWith('/connect-info')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length, -'/connect-info'.length));
					const decrypted = vssh.getSessionDecrypted(session.key, id);
					sendJson(res, 200, { session: decrypted });
					return;
				}
				if (req.method === 'PUT' && pathname.startsWith('/api/vssh/sessions/')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, vssh.saveSession(session.key, body, id));
					return;
				}
				if (req.method === 'DELETE' && pathname.startsWith('/api/vssh/sessions/')) {
					const id = decodeURIComponent(pathname.slice('/api/vssh/sessions/'.length));
					vssh.deleteSession(session.key, id);
					sendJson(res, 200, { ok: true });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/import') {
					const body = await readJsonBody(req);
					sendJson(res, 200, vssh.importFromVshoonJson(session.key, body.data ?? body));
					return;
				}

				// SFTP
				if (req.method === 'GET' && pathname === '/api/vssh/sftp/list') {
					const sessionId = url.searchParams.get('sessionId') || '';
					const remotePath = url.searchParams.get('path') || '.';
					const result = await vssh.sftpList(session.key, sessionId, remotePath);
					sendJson(res, 200, result);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/sftp/mkdir') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await vssh.sftpMkdir(session.key, body.sessionId, body.path));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/sftp/rename') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await vssh.sftpRename(session.key, body.sessionId, body.oldPath, body.newPath));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/sftp/delete') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await vssh.sftpDelete(session.key, body.sessionId, body.path, Boolean(body.isDirectory)));
					return;
				}
				if (req.method === 'GET' && pathname === '/api/vssh/sftp/download') {
					const sessionId = url.searchParams.get('sessionId') || '';
					const remotePath = url.searchParams.get('path') || '';
					const buf = await vssh.sftpReadBuffer(session.key, sessionId, remotePath);
					const fileName = remotePath.split('/').pop() || 'download';
					res.writeHead(200, {
						'Content-Type': 'application/octet-stream',
						'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
						'Content-Length': buf.length
					});
					res.end(buf);
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/sftp/upload') {
					const sessionId = url.searchParams.get('sessionId') || '';
					const remotePath = url.searchParams.get('path') || '';
					const buf = await readRawBody(req);
					sendJson(res, 200, await vssh.sftpWriteBuffer(session.key, sessionId, remotePath, buf));
					return;
				}
				if (req.method === 'GET' && pathname === '/api/vssh/sftp/read-text') {
					const sessionId = url.searchParams.get('sessionId') || '';
					const remotePath = url.searchParams.get('path') || '';
					const buf = await vssh.sftpReadBuffer(session.key, sessionId, remotePath, 2 * 1024 * 1024);
					sendJson(res, 200, { path: remotePath, content: buf.toString('utf8') });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/vssh/sftp/write-text') {
					const body = await readJsonBody(req);
					const buf = Buffer.from(String(body.content ?? ''), 'utf8');
					sendJson(res, 200, await vssh.sftpWriteBuffer(session.key, body.sessionId, body.path, buf));
					return;
				}
				if (req.method === 'GET' && pathname === '/api/vssh/terminals') {
					sendJson(res, 200, { terminals: vssh.listLiveTerminals() });
					return;
				}
				if (req.method === 'DELETE' && pathname === '/api/vssh/terminals') {
					vssh.closeAllTerminals();
					sendJson(res, 200, { ok: true });
					return;
				}
				if (req.method === 'DELETE' && pathname.startsWith('/api/vssh/terminals/')) {
					const terminalId = decodeURIComponent(pathname.slice('/api/vssh/terminals/'.length));
					sendJson(res, 200, { ok: true, closed: vssh.closeTerminal(terminalId) });
					return;
				}
				sendJson(res, 404, { error: 'VSsh API 경로를 찾을 수 없습니다.' });
				return;
			}

			// ── DBConn (Encrypted profiles + SQL execution) ───────────────
			if (pathname.startsWith('/api/dbconn/')) {
				const session = requireUnlockedSession(req, res);

				if (req.method === 'GET' && pathname === '/api/dbconn/profiles') {
					sendJson(res, 200, dbconn.listProfiles(session.key));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/profiles') {
					const body = await readJsonBody(req);
					sendJson(res, 201, dbconn.saveProfile(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname.startsWith('/api/dbconn/profiles/') && pathname.endsWith('/connect-info')) {
					const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length, -'/connect-info'.length));
					const decrypted = dbconn.getProfileDecrypted(session.key, id);
					sendJson(res, 200, { profile: decrypted });
					return;
				}
				if (req.method === 'POST' && pathname.startsWith('/api/dbconn/profiles/') && pathname.endsWith('/move')) {
					const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length, -'/move'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, dbconn.moveProfile(session.key, id, body.folder ?? ''));
					return;
				}
				if (req.method === 'PUT' && pathname.startsWith('/api/dbconn/profiles/')) {
					const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, dbconn.saveProfile(session.key, body, id));
					return;
				}
				if (req.method === 'DELETE' && pathname.startsWith('/api/dbconn/profiles/')) {
					const id = decodeURIComponent(pathname.slice('/api/dbconn/profiles/'.length));
					dbconn.deleteProfile(session.key, id);
					sendJson(res, 200, { ok: true });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/folders') {
					const body = await readJsonBody(req);
					sendJson(res, 201, dbconn.addFolder(session.key, body.folder));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/folders/move') {
					const body = await readJsonBody(req);
					sendJson(res, 200, dbconn.moveFolder(session.key, body.sourceFolder, body.targetParentFolder ?? ''));
					return;
				}
				if (req.method === 'DELETE' && pathname === '/api/dbconn/folders') {
					const folder = url.searchParams.get('folder') || '';
					dbconn.deleteFolder(session.key, folder);
					sendJson(res, 200, { ok: true });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/test') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await dbconn.testConnection(session.key, body));
					return;
				}
				if (req.method === 'GET' && pathname === '/api/dbconn/catalog') {
					const profileId = url.searchParams.get('profileId') || '';
					sendJson(res, 200, await dbconn.getCatalog(session.key, profileId));
					return;
				}
				if (req.method === 'GET' && pathname === '/api/dbconn/columns') {
					const profileId = url.searchParams.get('profileId') || '';
					const schema = url.searchParams.get('schema') || '';
					const table = url.searchParams.get('table') || '';
					sendJson(res, 200, { columns: await dbconn.getColumns(session.key, profileId, schema, table) });
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/query') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await dbconn.executeQuery(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/explain') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await dbconn.explainQuery(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/objects/detail') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await dbconn.getObjectDetail(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/objects/ddl') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await dbconn.extractObjectsDdl(session.key, body));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/objects/drop') {
					const body = await readJsonBody(req);
					sendJson(res, 200, await dbconn.dropObjects(session.key, body));
					return;
				}
				if (req.method === 'GET' && pathname === '/api/dbconn/sql-files') {
					const includeContent = url.searchParams.get('includeContent') === '1';
					sendJson(res, 200, sqlStore.listFiles({ includeContent }));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/sql-files') {
					const body = await readJsonBody(req);
					sendJson(res, 201, sqlStore.createFile(body));
					return;
				}
				if (req.method === 'PUT' && pathname === '/api/dbconn/sql-files/active') {
					const body = await readJsonBody(req);
					sendJson(res, 200, sqlStore.setActiveTab(body.activeTabId));
					return;
				}
				if (req.method === 'POST' && pathname === '/api/dbconn/sql-files/cleanup') {
					const body = await readJsonBody(req);
					sendJson(res, 200, sqlStore.cleanup(body));
					return;
				}
				if (req.method === 'PUT' && pathname.startsWith('/api/dbconn/sql-files/')) {
					const id = decodeURIComponent(pathname.slice('/api/dbconn/sql-files/'.length));
					const body = await readJsonBody(req);
					sendJson(res, 200, sqlStore.updateFile(id, body));
					return;
				}
				if (req.method === 'DELETE' && pathname.startsWith('/api/dbconn/sql-files/')) {
					const id = decodeURIComponent(pathname.slice('/api/dbconn/sql-files/'.length));
					sendJson(res, 200, sqlStore.deleteFile(id));
					return;
				}
				sendJson(res, 404, { error: 'DBConn API 경로를 찾을 수 없습니다.' });
				return;
			}

			// ── Vendor assets (local terminal engines, no CDN needed) ─────────────
			if (req.method === 'GET' && terminalAssets.has(pathname)) {
				const assetPath = terminalAssets.get(pathname);
				if (existsSync(assetPath)) {
					serveStaticFile(res, assetPath, config, 'public, max-age=86400');
					return;
				}
			}

			// ── Static PWA files ──────────────────────────────────────────
			if (req.method === 'GET' && !pathname.startsWith('/api/')) {
				const relPath = pathname === '/' ? '/index.html' : pathname;
				const candidate = resolve(publicDir, '.' + normalize(relPath));
				if (candidate.startsWith(publicDir) && existsSync(candidate) && statSync(candidate).isFile()) {
					const isImmutableAsset = relPath.startsWith('/vendor/') || relPath.startsWith('/icons/');
					const cacheControl = isImmutableAsset
						? 'public, max-age=86400'
						: 'no-store, no-cache, must-revalidate, max-age=0';
					serveStaticFile(res, candidate, config, cacheControl);
					return;
				}
				// SPA fallback
				const indexHtml = join(publicDir, 'index.html');
				if (existsSync(indexHtml)) {
					serveStaticFile(res, indexHtml, config, 'no-store, no-cache, must-revalidate, max-age=0');
					return;
				}
			}

			sendJson(res, 404, { error: '요청한 리소스를 찾을 수 없습니다.' });
		} catch (error) {
			sendError(res, error);
		}
	};

	const server = useTls
		? createHttpsServer({ cert: readFileSync(config.tlsCert), key: readFileSync(config.tlsKey) }, requestHandler)
		: createServer(requestHandler);

	// ── WebSocket: Interactive SSH PTY ────────────────────────────────────
	const wss = new WebSocketServer({ noServer: true });
	server.on('upgrade', (req, socket, head) => {
		let url;
		try {
			url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
		} catch {
			socket.destroy();
			return;
		}
		if (url.pathname !== '/ws/ssh') {
			socket.destroy();
			return;
		}
		const { session } = resolveSessionOrCloudflare(req, null);
		if (!session) {
			socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
			socket.destroy();
			return;
		}
		const sessionId = url.searchParams.get('sessionId') || '';
		const password = url.searchParams.get('password') || undefined;
		const terminalId = url.searchParams.get('terminalId') || undefined;
		const reconnect = url.searchParams.get('reconnect') === '1';
		wss.handleUpgrade(req, socket, head, ws => {
			vssh.attachTerminalWebSocket(ws, session.key, sessionId, password, { terminalId, reconnect });
		});
	});

	return {
		server,
		wss,
		config,
		vault,
		sessions,
		vsmm,
		sqlStore,
		vssh,
		dbconn,
		start() {
			return new Promise((resolveStart, rejectStart) => {
				server.once('error', rejectStart);
				server.listen(config.port, config.host, () => {
					server.off('error', rejectStart);
					resolveStart(server.address());
				});
			});
		},
		close() {
			vssh.closeAllTerminals();
			return new Promise(resolveClose => {
				for (const client of wss.clients) {
					try { client.close(); } catch { /* ignore */ }
				}
				wss.close(() => {
					server.close(() => resolveClose());
				});
			});
		}
	};
}

const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
	const instance = createHtoolsServer();
	instance.start().then(() => {
		const { host, port, blobDir, vsmmDir, vaultDir, tlsCert, tlsKey } = instance.config;
		const scheme = (tlsCert && tlsKey && existsSync(tlsCert) && existsSync(tlsKey)) ? 'https' : 'http';
		console.log(`[Htools] 서버 실행 중: ${scheme}://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
		console.log(`[Htools] Blob 경로: ${blobDir}`);
		console.log(`[Htools] VSMM 메모 경로: ${vsmmDir}`);
		console.log(`[Htools] 암호화 저장소: ${vaultDir}`);
	}).catch(error => {
		console.error('[Htools] 서버 시작 실패:', error);
		process.exit(1);
	});
}
