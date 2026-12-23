import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const moduleDir = dirname(fileURLToPath(import.meta.url));
export const htoolsRoot = resolve(moduleDir, '..');

function resolvePath(baseDir, value, fallback) {
	const raw = typeof value === 'string' && value.trim() ? value.trim() : fallback;
	return isAbsolute(raw) ? raw : resolve(baseDir, raw);
}

/**
 * Loads Htools runtime configuration from `htools.config.json` (or `HTOOLS_CONFIG`)
 * with environment variable overrides.
 */
export function loadConfig(explicitConfigPath) {
	const configPath = resolvePath(
		htoolsRoot,
		explicitConfigPath || process.env.HTOOLS_CONFIG,
		join(htoolsRoot, 'htools.config.json')
	);
	const configDir = dirname(configPath);
	let fileConfig = {};
	if (existsSync(configPath)) {
		const raw = readFileSync(configPath, 'utf8').replace(/^\ufeff/, '');
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === 'object') {
			fileConfig = parsed;
		}
	}

	const rawPort = process.env.HTOOLS_PORT ?? fileConfig.port ?? 3080;
	const parsedPort = Number.parseInt(String(rawPort), 10);
	const port = Number.isInteger(parsedPort) && parsedPort >= 0 && parsedPort <= 65535 ? parsedPort : 3080;

	const host = (process.env.HTOOLS_HOST ?? fileConfig.host ?? '0.0.0.0').toString().trim() || '0.0.0.0';
	const blobDir = resolvePath(configDir, process.env.HTOOLS_BLOB_DIR ?? fileConfig.blobDir, './blob');
	const vsmmDir = resolvePath(configDir, process.env.HTOOLS_VSMM_DIR ?? fileConfig.vsmmDir, join(blobDir, 'vsmm'));
	const sqlDir = resolvePath(configDir, process.env.HTOOLS_SQL_DIR ?? fileConfig.sqlDir, join(blobDir, 'sql'));
	const vaultDir = resolvePath(configDir, process.env.HTOOLS_VAULT_DIR ?? fileConfig.vaultDir, join(blobDir, '_vault'));

	const ttlRaw = Number(process.env.HTOOLS_SESSION_TTL_HOURS ?? fileConfig.sessionTtlHours ?? 72);
	const sessionTtlHours = Number.isFinite(ttlRaw) && ttlRaw > 0 ? ttlRaw : 72;

	const maxRowsRaw = Number.parseInt(String(process.env.HTOOLS_DB_MAX_ROWS ?? fileConfig.dbDefaultMaxRows ?? 1000), 10);
	const dbDefaultMaxRows = Number.isInteger(maxRowsRaw) && maxRowsRaw > 0 ? Math.min(maxRowsRaw, 100000) : 1000;

	const allowFrameAncestors = typeof (process.env.HTOOLS_FRAME_ANCESTORS ?? fileConfig.allowFrameAncestors) === 'string'
		? String(process.env.HTOOLS_FRAME_ANCESTORS ?? fileConfig.allowFrameAncestors).trim()
		: '*';

	const masterPasswordEnv = typeof process.env.HTOOLS_MASTER_PASSWORD === 'string' && process.env.HTOOLS_MASTER_PASSWORD.length > 0
		? process.env.HTOOLS_MASTER_PASSWORD
		: undefined;

	const allowLocalVsmmSyncWithoutToken = fileConfig.allowLocalVsmmSyncWithoutToken !== false;

	const rawCfBypass = process.env.HTOOLS_CF_ACCESS_BYPASS ?? fileConfig.cfAccessBypass;
	const cfAccessBypass = rawCfBypass === undefined
		? true
		: !['false', '0', 'no', 'off'].includes(String(rawCfBypass).trim().toLowerCase());

	const rawCfEmails = process.env.HTOOLS_CF_ALLOWED_EMAILS ?? fileConfig.cfAccessAllowedEmails;
	const cfAccessAllowedEmails = Array.isArray(rawCfEmails)
		? rawCfEmails.map(e => String(e || '').trim().toLowerCase()).filter(Boolean)
		: (typeof rawCfEmails === 'string' && rawCfEmails.trim()
			? rawCfEmails.split(',').map(e => e.trim().toLowerCase()).filter(Boolean)
			: []);

	const rawTlsCert = process.env.HTOOLS_TLS_CERT ?? fileConfig.tlsCert;
	const rawTlsKey = process.env.HTOOLS_TLS_KEY ?? fileConfig.tlsKey;
	const tlsCert = typeof rawTlsCert === 'string' && rawTlsCert.trim() ? resolvePath(configDir, rawTlsCert, '') : undefined;
	const tlsKey = typeof rawTlsKey === 'string' && rawTlsKey.trim() ? resolvePath(configDir, rawTlsKey, '') : undefined;

	return {
		configPath,
		port,
		host,
		blobDir,
		vsmmDir,
		sqlDir,
		vaultDir,
		sessionTtlHours,
		dbDefaultMaxRows,
		allowFrameAncestors,
		allowLocalVsmmSyncWithoutToken,
		cfAccessBypass,
		cfAccessAllowedEmails,
		masterPasswordEnv,
		tlsCert,
		tlsKey
	};
}

export function ensureStorageDirs(config) {
	mkdirSync(config.blobDir, { recursive: true });
	mkdirSync(config.vsmmDir, { recursive: true });
	mkdirSync(config.sqlDir || join(config.blobDir, 'sql'), { recursive: true });
	mkdirSync(config.vaultDir, { recursive: true });
}
