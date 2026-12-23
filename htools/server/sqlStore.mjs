import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const META_FILE = '.sql-meta.json';
const MAX_SQL_BYTES = 10 * 1024 * 1024;

function sanitizeTitleForFilename(title) {
	const clean = String(title || 'SQL').trim()
		.replace(/[\\/:*?"<>|\0\r\n]+/g, '_')
		.replace(/\s+/g, '_')
		.replace(/^\.+/, '')
		.slice(0, 48);
	return clean || 'SQL';
}

function buildSqlFileName(title, now = new Date()) {
	const pad = n => String(n).padStart(2, '0');
	const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	const rand = randomBytes(2).toString('hex');
	const slug = sanitizeTitleForFilename(title);
	return `${stamp}_${rand}_${slug}.sql`;
}

function makePreview(content, maxLen = 140) {
	const collapsed = String(content || '').replace(/\s+/g, ' ').trim();
	if (collapsed.length <= maxLen) return collapsed;
	return `${collapsed.slice(0, maxLen - 1)}…`;
}

/**
 * Blob-backed SQL query page store (`<blobDir>/sql/*.sql` + `.sql-meta.json`).
 * Persists DBConn SQL editor pages as individual `.sql` files on the server and
 * provides cleanup operations (empty files, older-than-N-days, selected IDs, all).
 */
export class SqlStore {
	constructor(sqlDir) {
		this.sqlDir = sqlDir;
		mkdirSync(this.sqlDir, { recursive: true });
	}

	metaPath() {
		return join(this.sqlDir, META_FILE);
	}

	readMeta() {
		mkdirSync(this.sqlDir, { recursive: true });
		try {
			if (existsSync(this.metaPath())) {
				const parsed = JSON.parse(readFileSync(this.metaPath(), 'utf8'));
				if (parsed && typeof parsed === 'object' && Array.isArray(parsed.tabs)) {
					return {
						version: 1,
						activeTabId: typeof parsed.activeTabId === 'string' ? parsed.activeTabId : null,
						tabs: parsed.tabs.filter(t => t && typeof t.id === 'string' && typeof t.fileName === 'string')
					};
				}
			}
		} catch { /* rebuild from disk */ }
		return { version: 1, activeTabId: null, tabs: [] };
	}

	writeMeta(meta) {
		mkdirSync(this.sqlDir, { recursive: true });
		writeFileSync(this.metaPath(), JSON.stringify({
			version: 1,
			activeTabId: meta.activeTabId ?? null,
			tabs: meta.tabs
		}, null, '\t') + '\n', 'utf8');
	}

	/**
	 * Reconciles `.sql-meta.json` with actual `.sql` files on disk so manually placed or deleted
	 * files stay synchronized.
	 */
	reconcile() {
		mkdirSync(this.sqlDir, { recursive: true });
		const meta = this.readMeta();
		const diskNames = new Set(
			readdirSync(this.sqlDir).filter(name => name.endsWith('.sql') && !name.startsWith('.'))
		);

		let changed = false;
		const kept = [];
		const seenFiles = new Set();

		for (const tab of meta.tabs) {
			const safeFile = basename(tab.fileName);
			if (!diskNames.has(safeFile)) {
				changed = true;
				continue;
			}
			seenFiles.add(safeFile);
			kept.push({ ...tab, fileName: safeFile });
		}

		for (const fileName of [...diskNames].sort()) {
			if (seenFiles.has(fileName)) continue;
			const st = statSync(join(this.sqlDir, fileName));
			const baseTitle = fileName.replace(/\.sql$/i, '');
			kept.push({
				id: `sql-${randomBytes(6).toString('hex')}`,
				fileName,
				title: baseTitle,
				profileId: null,
				createdAt: Math.round(st.birthtimeMs || st.mtimeMs),
				updatedAt: Math.round(st.mtimeMs)
			});
			changed = true;
		}

		let activeTabId = meta.activeTabId;
		if (activeTabId && !kept.some(t => t.id === activeTabId)) {
			activeTabId = kept[0]?.id ?? null;
			changed = true;
		}

		const reconciled = { version: 1, activeTabId, tabs: kept };
		if (changed) {
			this.writeMeta(reconciled);
		}
		return reconciled;
	}

	listFiles({ includeContent = false } = {}) {
		const meta = this.reconcile();
		let totalSize = 0;
		let emptyCount = 0;

		const files = meta.tabs.map(tab => {
			const fullPath = join(this.sqlDir, tab.fileName);
			let content = '';
			let size = 0;
			let updatedAt = tab.updatedAt || Date.now();
			try {
				const st = statSync(fullPath);
				size = st.size;
				updatedAt = Math.round(st.mtimeMs);
				content = readFileSync(fullPath, 'utf8');
			} catch { /* ignore */ }
			const isEmpty = content.trim().length === 0;
			totalSize += size;
			if (isEmpty) emptyCount++;
			const entry = {
				id: tab.id,
				fileName: tab.fileName,
				title: tab.title,
				profileId: tab.profileId ?? null,
				size,
				isEmpty,
				createdAt: tab.createdAt || updatedAt,
				updatedAt,
				preview: makePreview(content)
			};
			if (includeContent) {
				entry.sql = content;
			}
			return entry;
		});

		return {
			sqlDir: this.sqlDir,
			activeTabId: meta.activeTabId ?? files[0]?.id ?? null,
			totalCount: files.length,
			emptyCount,
			totalSize,
			files
		};
	}

	createFile({ title, sql = '', profileId = null } = {}) {
		const meta = this.reconcile();
		const nextNum = meta.tabs.length + 1;
		const cleanTitle = (typeof title === 'string' && title.trim()) ? title.trim().slice(0, 80) : `SQL-${nextNum}`;
		const text = typeof sql === 'string' ? sql : '';
		if (Buffer.byteLength(text, 'utf8') > MAX_SQL_BYTES) {
			throw new Error('SQL 파일 크기가 허용 한도(10MB)를 초과했습니다.');
		}

		const now = Date.now();
		let fileName = buildSqlFileName(cleanTitle, new Date(now));
		while (existsSync(join(this.sqlDir, fileName))) {
			fileName = buildSqlFileName(cleanTitle, new Date(now));
		}

		const fullPath = join(this.sqlDir, fileName);
		writeFileSync(fullPath, text, 'utf8');

		const tab = {
			id: `sql-${randomBytes(6).toString('hex')}`,
			fileName,
			title: cleanTitle,
			profileId: profileId ?? null,
			createdAt: now,
			updatedAt: now
		};
		meta.tabs.push(tab);
		meta.activeTabId = tab.id;
		this.writeMeta(meta);

		const size = Buffer.byteLength(text, 'utf8');
		return {
			...tab,
			sql: text,
			size,
			isEmpty: text.trim().length === 0,
			preview: makePreview(text)
		};
	}

	updateFile(id, patch = {}) {
		const meta = this.reconcile();
		const tab = meta.tabs.find(t => t.id === id);
		if (!tab) {
			const err = new Error('SQL 파일을 찾을 수 없습니다.');
			err.statusCode = 404;
			throw err;
		}
		const fullPath = join(this.sqlDir, tab.fileName);
		let content = existsSync(fullPath) ? readFileSync(fullPath, 'utf8') : '';

		if (typeof patch.sql === 'string') {
			if (Buffer.byteLength(patch.sql, 'utf8') > MAX_SQL_BYTES) {
				throw new Error('SQL 파일 크기가 허용 한도(10MB)를 초과했습니다.');
			}
			content = patch.sql;
			writeFileSync(fullPath, content, 'utf8');
		}
		if (typeof patch.title === 'string' && patch.title.trim()) {
			tab.title = patch.title.trim().slice(0, 80);
		}
		if ('profileId' in patch) {
			tab.profileId = patch.profileId ?? null;
		}
		tab.updatedAt = Date.now();
		this.writeMeta(meta);

		const size = Buffer.byteLength(content, 'utf8');
		return {
			...tab,
			sql: content,
			size,
			isEmpty: content.trim().length === 0,
			preview: makePreview(content)
		};
	}

	setActiveTab(activeTabId) {
		const meta = this.reconcile();
		if (activeTabId && meta.tabs.some(t => t.id === activeTabId)) {
			meta.activeTabId = activeTabId;
			this.writeMeta(meta);
		}
		return { ok: true, activeTabId: meta.activeTabId };
	}

	deleteFile(id) {
		const meta = this.reconcile();
		const idx = meta.tabs.findIndex(t => t.id === id);
		if (idx === -1) {
			return { ok: true, deleted: false };
		}
		const [removed] = meta.tabs.splice(idx, 1);
		const fullPath = join(this.sqlDir, removed.fileName);
		try {
			if (existsSync(fullPath)) unlinkSync(fullPath);
		} catch { /* ignore */ }
		if (meta.activeTabId === id) {
			const next = meta.tabs[idx] || meta.tabs[idx - 1] || null;
			meta.activeTabId = next?.id ?? null;
		}
		this.writeMeta(meta);
		return { ok: true, deleted: true, activeTabId: meta.activeTabId };
	}

	/**
	 * Cleans up stored SQL files by mode:
	 * - 'empty': removes whitespace-only / empty SQL files
	 * - 'olderThanDays': removes files whose mtime is older than `days` days
	 * - 'ids': removes files matching `ids`
	 * - 'all': removes all SQL files
	 */
	cleanup({ mode = 'empty', days = 30, ids = [] } = {}) {
		const meta = this.reconcile();
		const now = Date.now();
		const cutoffMs = now - Math.max(0, Number(days) || 0) * 24 * 60 * 60 * 1000;
		const idSet = new Set(Array.isArray(ids) ? ids : []);

		let deletedCount = 0;
		let freedBytes = 0;
		const kept = [];

		for (const tab of meta.tabs) {
			const fullPath = join(this.sqlDir, tab.fileName);
			let size = 0;
			let updatedAt = tab.updatedAt || now;
			let isEmpty = false;
			try {
				const st = statSync(fullPath);
				size = st.size;
				updatedAt = Math.round(st.mtimeMs);
				isEmpty = readFileSync(fullPath, 'utf8').trim().length === 0;
			} catch {
				isEmpty = true;
			}

			let shouldDelete = false;
			if (mode === 'all') {
				shouldDelete = true;
			} else if (mode === 'empty') {
				shouldDelete = isEmpty;
			} else if (mode === 'olderThanDays') {
				shouldDelete = updatedAt < cutoffMs;
			} else if (mode === 'ids') {
				shouldDelete = idSet.has(tab.id);
			}

			if (shouldDelete) {
				try {
					if (existsSync(fullPath)) unlinkSync(fullPath);
				} catch { /* ignore */ }
				deletedCount++;
				freedBytes += size;
			} else {
				kept.push(tab);
			}
		}

		meta.tabs = kept;
		if (meta.activeTabId && !kept.some(t => t.id === meta.activeTabId)) {
			meta.activeTabId = kept[0]?.id ?? null;
		}
		this.writeMeta(meta);

		return {
			ok: true,
			deletedCount,
			freedBytes,
			remainingCount: kept.length
		};
	}
}
