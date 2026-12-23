import { randomBytes } from 'node:crypto';

const COOKIE_NAME = 'htools_session';

export function parseCookies(cookieHeader) {
	const result = Object.create(null);
	if (typeof cookieHeader !== 'string' || !cookieHeader) {
		return result;
	}
	for (const part of cookieHeader.split(';')) {
		const idx = part.indexOf('=');
		if (idx <= 0) {
			continue;
		}
		const name = part.slice(0, idx).trim();
		const value = part.slice(idx + 1).trim();
		if (name) {
			try {
				result[name] = decodeURIComponent(value);
			} catch {
				result[name] = value;
			}
		}
	}
	return result;
}

/**
 * In-memory session manager that holds the derived AES-256 key only while a session is unlocked.
 */
export class SessionManager {
	constructor(ttlHours = 72) {
		this.ttlMs = Math.max(1, ttlHours) * 60 * 60 * 1000;
		this.sessions = new Map();
	}

	create(key) {
		this.prune();
		const token = randomBytes(32).toString('base64url');
		const now = Date.now();
		this.sessions.set(token, {
			token,
			key,
			createdAt: now,
			expiresAt: now + this.ttlMs
		});
		return token;
	}

	get(token) {
		if (typeof token !== 'string' || !token) {
			return null;
		}
		const entry = this.sessions.get(token);
		if (!entry) {
			return null;
		}
		if (entry.expiresAt <= Date.now()) {
			this.sessions.delete(token);
			return null;
		}
		entry.expiresAt = Date.now() + this.ttlMs;
		return entry;
	}

	getFromRequest(req) {
		const authHeader = req.headers.authorization;
		if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
			const bearer = authHeader.slice(7).trim();
			const session = this.get(bearer);
			if (session) {
				return session;
			}
		}
		const headerToken = req.headers['x-htools-session'];
		if (typeof headerToken === 'string' && headerToken.trim()) {
			const session = this.get(headerToken.trim());
			if (session) {
				return session;
			}
		}
		const cookies = parseCookies(req.headers.cookie);
		if (cookies[COOKIE_NAME]) {
			return this.get(cookies[COOKIE_NAME]);
		}
		try {
			const url = new URL(req.url || '/', 'http://localhost');
			const q = url.searchParams.get('session');
			if (q) {
				return this.get(q);
			}
		} catch {
			// Ignore malformed URL
		}
		return null;
	}

	revoke(token) {
		if (token) {
			this.sessions.delete(token);
		}
	}

	replaceAllKeys(newKey) {
		for (const entry of this.sessions.values()) {
			entry.key = newKey;
		}
	}

	clearAll() {
		this.sessions.clear();
	}

	prune() {
		const now = Date.now();
		for (const [token, entry] of this.sessions.entries()) {
			if (entry.expiresAt <= now) {
				this.sessions.delete(token);
			}
		}
	}

	buildSetCookieHeader(token, clear = false) {
		if (clear) {
			return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
		}
		const maxAge = Math.floor(this.ttlMs / 1000);
		return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`;
	}
}
