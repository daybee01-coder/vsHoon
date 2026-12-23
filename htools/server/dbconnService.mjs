import { randomUUID } from 'node:crypto';
import {
	buildDropObjectSql,
	DEFAULT_DB_PORTS,
	dropDbObjects,
	executeWithDbProfile,
	explainDbQuery,
	extractDbObjectsDdl,
	getDbCatalog,
	getDbColumns,
	getDbObjectDetail,
	isDestructiveOrWriteSql,
	runDbQuery,
	serializeCellValue,
	splitSqlStatements,
	stripLeadingSqlComments,
	testDbProfile
} from './dbExecutor.mjs';

export { buildDropObjectSql, isDestructiveOrWriteSql, serializeCellValue, splitSqlStatements, stripLeadingSqlComments };

const STORE_NAME = 'dbconn-profiles';
const DEFAULT_PORTS = DEFAULT_DB_PORTS;

function defaultStore() {
	return { version: 1, folders: [], profiles: [] };
}

function sanitizeProfileForList(profile) {
	return {
		id: profile.id,
		name: profile.name,
		dialect: profile.dialect,
		host: profile.host,
		port: profile.port,
		database: profile.database,
		user: profile.user,
		readOnly: profile.readOnly === true,
		useLocalBridge: profile.useLocalBridge === true,
		environment: profile.environment || 'development',
		folder: profile.folder || '',
		tls: profile.tls || { enabled: false, rejectUnauthorized: true },
		oracle: profile.oracle,
		connectTimeoutMs: profile.connectTimeoutMs || 15000,
		hasPassword: Boolean(profile.password),
		createdAt: profile.createdAt || 0
	};
}

/**
 * Encrypted DBConn profile store + multi-dialect SQL execution & catalog service.
 * Profiles & passwords are stored encrypted on disk (`dbconn-profiles.enc`) via CryptoVault.
 */
export class DbconnService {
	constructor(vault, defaultMaxRows = 1000) {
		this.vault = vault;
		this.defaultMaxRows = defaultMaxRows;
	}

	readStore(key) {
		const data = this.vault.readEncrypted(STORE_NAME, key, defaultStore);
		if (!data || !Array.isArray(data.profiles)) {
			return defaultStore();
		}
		return {
			version: 1,
			folders: Array.isArray(data.folders) ? data.folders : [],
			profiles: data.profiles
		};
	}

	writeStore(key, store) {
		this.vault.writeEncrypted(STORE_NAME, store, key);
	}

	listProfiles(key) {
		const store = this.readStore(key);
		const folderSet = new Set(store.folders.filter(f => typeof f === 'string' && f.trim()));
		for (const p of store.profiles) {
			if (p.folder) folderSet.add(p.folder);
		}
		return {
			folders: [...folderSet].sort((a, b) => a.localeCompare(b, 'ko')),
			profiles: store.profiles
				.map(sanitizeProfileForList)
				.sort((a, b) => a.name.localeCompare(b.name, 'ko'))
		};
	}

	getProfileDecrypted(key, id) {
		const store = this.readStore(key);
		const profile = store.profiles.find(p => p.id === id);
		if (!profile) {
			throw new Error('데이터베이스 연결 프로필을 찾을 수 없습니다.');
		}
		return profile;
	}

	addFolder(key, folderPath) {
		const normalized = String(folderPath || '').trim().replace(/^\/+|\/+$/g, '');
		if (!normalized) throw new Error('폴더 이름을 입력하세요.');
		const store = this.readStore(key);
		if (!store.folders.includes(normalized)) {
			store.folders.push(normalized);
			this.writeStore(key, store);
		}
		return { folder: normalized };
	}

	deleteFolder(key, folderPath) {
		const target = String(folderPath || '').trim();
		const store = this.readStore(key);
		store.folders = store.folders.filter(f => f !== target && !f.startsWith(`${target}/`));
		for (const p of store.profiles) {
			if (p.folder === target || (p.folder && p.folder.startsWith(`${target}/`))) {
				p.folder = '';
			}
		}
		this.writeStore(key, store);
	}

	moveProfile(key, id, targetFolder = '') {
		const normalized = String(targetFolder || '').trim().replace(/^\/+|\/+$/g, '');
		const store = this.readStore(key);
		const profile = store.profiles.find(p => p.id === id);
		if (!profile) throw new Error('연결 프로필을 찾을 수 없습니다.');
		if (normalized && !store.folders.includes(normalized)) {
			store.folders.push(normalized);
		}
		profile.folder = normalized;
		this.writeStore(key, store);
		return sanitizeProfileForList(profile);
	}

	moveFolder(key, sourceFolder, targetParentFolder = '') {
		const src = String(sourceFolder || '').trim().replace(/^\/+|\/+$/g, '');
		const dstParent = String(targetParentFolder || '').trim().replace(/^\/+|\/+$/g, '');
		if (!src) throw new Error('이동할 폴더를 지정하세요.');
		const leaf = src.split('/').pop();
		const nextPath = dstParent ? `${dstParent}/${leaf}` : leaf;
		if (nextPath === src) {
			return { folder: src };
		}
		if (dstParent === src || dstParent.startsWith(`${src}/`)) {
			throw new Error('폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.');
		}
		const store = this.readStore(key);
		const remap = val => {
			if (val === src) return nextPath;
			if (val.startsWith(`${src}/`)) return `${nextPath}${val.slice(src.length)}`;
			return val;
		};
		store.folders = [...new Set(store.folders.map(remap))];
		if (!store.folders.includes(nextPath)) store.folders.push(nextPath);
		for (const p of store.profiles) {
			if (p.folder) p.folder = remap(p.folder);
		}
		this.writeStore(key, store);
		return { folder: nextPath };
	}

	saveProfile(key, input, existingId = null) {
		const dialect = input.dialect;
		if (!['mysql', 'mariadb', 'postgres', 'oracle'].includes(dialect)) {
			throw new Error('지원하는 DB 종류는 mysql, mariadb, postgres, oracle 입니다.');
		}
		const name = String(input.name || '').trim();
		const host = String(input.host || '').trim() || 'localhost';
		const port = Number.parseInt(String(input.port ?? DEFAULT_PORTS[dialect]), 10);
		if (!name) throw new Error('연결 이름을 입력하세요.');
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			throw new Error('포트는 1~65535 사이여야 합니다.');
		}

		const store = this.readStore(key);
		const folder = String(input.folder || '').trim().replace(/^\/+|\/+$/g, '');
		if (folder && !store.folders.includes(folder)) {
			store.folders.push(folder);
		}

		if (existingId) {
			const idx = store.profiles.findIndex(p => p.id === existingId);
			if (idx === -1) throw new Error('연결 프로필을 찾을 수 없습니다.');
			const prev = store.profiles[idx];
			const updated = {
				...prev,
				name,
				dialect,
				host,
				port,
				database: String(input.database ?? prev.database ?? '').trim(),
				user: String(input.user ?? prev.user ?? '').trim(),
				password: input.clearPassword ? '' : (typeof input.password === 'string' && input.password.length > 0 ? input.password : prev.password),
				readOnly: input.readOnly === true,
				useLocalBridge: input.useLocalBridge === true,
				environment: ['development', 'staging', 'production'].includes(input.environment) ? input.environment : (prev.environment || 'development'),
				folder,
				tls: {
					enabled: Boolean(input.tls?.enabled),
					rejectUnauthorized: input.tls?.rejectUnauthorized !== false
				},
				oracle: dialect === 'oracle'
					? {
						connectType: input.oracle?.connectType === 'sid' ? 'sid' : 'service',
						connectString: typeof input.oracle?.connectString === 'string' ? input.oracle.connectString.trim() : ''
					}
					: undefined,
				connectTimeoutMs: Number(input.connectTimeoutMs) || prev.connectTimeoutMs || 15000
			};
			store.profiles[idx] = updated;
			this.writeStore(key, store);
			return sanitizeProfileForList(updated);
		}

		const created = {
			id: randomUUID(),
			name,
			dialect,
			host,
			port,
			database: String(input.database || '').trim(),
			user: String(input.user || '').trim(),
			password: typeof input.password === 'string' ? input.password : '',
			readOnly: input.readOnly === true,
			useLocalBridge: input.useLocalBridge === true,
			environment: ['development', 'staging', 'production'].includes(input.environment) ? input.environment : 'development',
			folder,
			tls: {
				enabled: Boolean(input.tls?.enabled),
				rejectUnauthorized: input.tls?.rejectUnauthorized !== false
			},
			oracle: dialect === 'oracle'
				? {
					connectType: input.oracle?.connectType === 'sid' ? 'sid' : 'service',
					connectString: typeof input.oracle?.connectString === 'string' ? input.oracle.connectString.trim() : ''
				}
				: undefined,
			connectTimeoutMs: Number(input.connectTimeoutMs) || 15000,
			createdAt: Date.now()
		};
		store.profiles.push(created);
		this.writeStore(key, store);
		return sanitizeProfileForList(created);
	}

	deleteProfile(key, id) {
		const store = this.readStore(key);
		store.profiles = store.profiles.filter(p => p.id !== id);
		this.writeStore(key, store);
	}

	async resolveTargetProfile(key, input) {
		if (input.profileId) {
			const stored = this.getProfileDecrypted(key, input.profileId);
			return {
				...stored,
				...(input.password ? { password: input.password } : {})
			};
		}
		return {
			dialect: input.dialect,
			host: String(input.host || 'localhost').trim(),
			port: Number(input.port) || DEFAULT_PORTS[input.dialect] || 3306,
			database: String(input.database || '').trim(),
			user: String(input.user || '').trim(),
			password: typeof input.password === 'string' ? input.password : '',
			readOnly: input.readOnly === true,
			tls: input.tls || { enabled: false, rejectUnauthorized: true },
			oracle: input.oracle,
			connectTimeoutMs: Number(input.connectTimeoutMs) || 15000
		};
	}

	async testConnection(key, input) {
		const profile = await this.resolveTargetProfile(key, input);
		return testDbProfile(profile);
	}

	async getCatalog(key, profileId) {
		const profile = this.getProfileDecrypted(key, profileId);
		return getDbCatalog(profile);
	}

	async getColumns(key, profileId, schema, table) {
		const profile = this.getProfileDecrypted(key, profileId);
		return getDbColumns(profile, schema, table);
	}

	async executeQuery(key, { profileId, sql, maxRows }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return runDbQuery(profile, sql, maxRows ?? this.defaultMaxRows);
	}

	async explainQuery(key, { profileId, sql, analyze = false }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return explainDbQuery(profile, sql, Boolean(analyze));
	}

	async getObjectDetail(key, { profileId, ref }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return getDbObjectDetail(profile, ref);
	}

	async extractObjectsDdl(key, { profileId, objects }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return extractDbObjectsDdl(profile, objects);
	}

	async dropObjects(key, { profileId, objects }) {
		const profile = this.getProfileDecrypted(key, profileId);
		return dropDbObjects(profile, objects);
	}

	async executeWithProfile(profile, sql, maxRows, params = []) {
		return executeWithDbProfile(profile, sql, maxRows, params);
	}
}
