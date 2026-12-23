import mysql from 'mysql2/promise';
import pg from 'pg';

const WRITE_SQL_RE = /^\s*(?:insert|update|delete|drop|alter|truncate|create|grant|revoke|merge|replace|call|exec)\b/i;

export const DEFAULT_DB_PORTS = {
	mysql: 3306,
	mariadb: 3306,
	postgres: 5432,
	oracle: 1521
};

export function stripLeadingSqlComments(sql) {
	let text = String(sql || '');
	while (true) {
		const trimmed = text.trimStart();
		if (trimmed.startsWith('--')) {
			const nl = trimmed.indexOf('\n');
			text = nl === -1 ? '' : trimmed.slice(nl + 1);
		} else if (trimmed.startsWith('/*')) {
			const end = trimmed.indexOf('*/');
			text = end === -1 ? '' : trimmed.slice(end + 2);
		} else {
			return trimmed;
		}
	}
}

export function isDestructiveOrWriteSql(sql) {
	return WRITE_SQL_RE.test(stripLeadingSqlComments(sql));
}

export function quoteIdentifier(name, dialect = 'postgres') {
	const text = String(name || '');
	if (dialect === 'mysql' || dialect === 'mariadb') {
		return `\`${text.replace(/`/g, '``')}\``;
	}
	return `"${text.replace(/"/g, '""')}"`;
}

export function quoteQualified(schema, name, dialect = 'postgres') {
	if (schema) {
		return `${quoteIdentifier(schema, dialect)}.${quoteIdentifier(name, dialect)}`;
	}
	return quoteIdentifier(name, dialect);
}

const DROP_KEYWORDS = {
	table: 'TABLE',
	view: 'VIEW',
	'materialized-view': 'MATERIALIZED VIEW',
	index: 'INDEX',
	sequence: 'SEQUENCE',
	function: 'FUNCTION',
	procedure: 'PROCEDURE',
	package: 'PACKAGE',
	synonym: 'SYNONYM',
	type: 'TYPE'
};

/**
 * Builds a dialect-accurate DROP statement for tables, views, indexes, sequences, routines, etc.
 */
export function buildDropObjectSql(object, dialect = 'postgres') {
	if (!object || !object.name || !Object.hasOwn(DROP_KEYWORDS, object.kind)) {
		return null;
	}
	const { kind, schema, name } = object;
	if ((kind === 'materialized-view' && (dialect === 'mysql' || dialect === 'mariadb'))
		|| (kind === 'sequence' && dialect === 'mysql')
		|| ((kind === 'package' || kind === 'synonym') && dialect !== 'oracle')
		|| (kind === 'type' && (dialect === 'mysql' || dialect === 'mariadb'))) {
		return null;
	}
	if (kind === 'index') {
		if (dialect === 'mysql' || dialect === 'mariadb') {
			if (!object.table) return null;
			return `DROP INDEX ${quoteIdentifier(name, dialect)} ON ${quoteQualified(schema, object.table, dialect)}`;
		}
		return `DROP INDEX ${quoteQualified(schema, name, dialect)}`;
	}
	let target = quoteQualified(schema, name, dialect);
	if (dialect === 'postgres' && (kind === 'function' || kind === 'procedure') && typeof object.dropArguments === 'string') {
		target += `(${object.dropArguments})`;
	}
	return `DROP ${DROP_KEYWORDS[kind]} ${target}`;
}

export function buildApproximateTableDdl(ref, columns = [], indexes = [], foreignKeys = [], dialect = 'postgres') {
	if (!columns.length) return '';
	const lines = [`CREATE TABLE ${quoteQualified(ref.schema, ref.name, dialect)} (`];
	const body = [];
	for (const col of columns) {
		let line = `  ${quoteIdentifier(col.name, dialect)} ${col.typeName}`;
		if (col.defaultValue !== undefined && col.defaultValue !== null && String(col.defaultValue).trim() !== '') {
			line += ` DEFAULT ${col.defaultValue}`;
		}
		if (!col.nullable) {
			line += ' NOT NULL';
		}
		body.push(line);
	}
	const pkCols = columns.filter(c => c.isPrimaryKey);
	if (pkCols.length) {
		body.push(`  PRIMARY KEY (${pkCols.map(c => quoteIdentifier(c.name, dialect)).join(', ')})`);
	}
	for (const fk of foreignKeys || []) {
		if (!fk.columns?.length || !fk.referencedColumns?.length) continue;
		let fkLine = `  CONSTRAINT ${quoteIdentifier(fk.name, dialect)} FOREIGN KEY (${fk.columns.map(c => quoteIdentifier(c, dialect)).join(', ')}) REFERENCES ${quoteQualified(fk.referencedSchema, fk.referencedTable, dialect)} (${fk.referencedColumns.map(c => quoteIdentifier(c, dialect)).join(', ')})`;
		if (fk.onDelete && fk.onDelete !== 'NO ACTION') fkLine += ` ON DELETE ${fk.onDelete}`;
		if (fk.onUpdate && fk.onUpdate !== 'NO ACTION') fkLine += ` ON UPDATE ${fk.onUpdate}`;
		body.push(fkLine);
	}
	lines.push(body.join(',\n'));
	lines.push(');');

	const pkSet = new Set(pkCols.map(c => c.name.toLowerCase()));
	for (const idx of indexes || []) {
		if (!idx.columns?.length) continue;
		const isPkIdx = idx.unique && idx.columns.length === pkSet.size && idx.columns.every(c => pkSet.has(c.toLowerCase()));
		if (isPkIdx || String(idx.name).toUpperCase() === 'PRIMARY') continue;
		const colExpr = idx.columns.map(c => (/^[A-Za-z_][A-Za-z0-9_$]*$/.test(c) ? quoteIdentifier(c, dialect) : c)).join(', ');
		lines.push(`CREATE ${idx.unique ? 'UNIQUE ' : ''}INDEX ${quoteIdentifier(idx.name, dialect)} ON ${quoteQualified(ref.schema, ref.name, dialect)} (${colExpr});`);
	}
	return lines.join('\n');
}

/**
 * Splits a SQL script into individual executable statements on top-level semicolons,
 * ignoring semicolons inside string literals, quoted identifiers, dollar-quoted blocks, and comments.
 */
export function splitSqlStatements(sql) {
	const text = String(sql || '');
	const statements = [];
	let start = 0;
	let state = 'code'; // 'code' | 'single' | 'double' | 'backtick' | 'lineComment' | 'blockComment' | 'dollar'
	let dollarTag = '';

	const pushSlice = end => {
		const chunk = text.slice(start, end).trim();
		if (chunk && stripLeadingSqlComments(chunk).length > 0) {
			statements.push(chunk);
		}
	};

	for (let i = 0; i < text.length; i++) {
		const ch = text[i];
		const next = text[i + 1];

		if (state === 'code') {
			if (ch === ';') {
				pushSlice(i);
				start = i + 1;
			} else if (ch === "'") {
				state = 'single';
			} else if (ch === '"') {
				state = 'double';
			} else if (ch === '`') {
				state = 'backtick';
			} else if (ch === '-' && next === '-') {
				state = 'lineComment';
				i++;
			} else if (ch === '/' && next === '*') {
				state = 'blockComment';
				i++;
			} else if (ch === '$') {
				const m = /^\$([A-Za-z0-9_]*)\$/.exec(text.slice(i));
				if (m) {
					dollarTag = m[0];
					state = 'dollar';
					i += dollarTag.length - 1;
				}
			}
		} else if (state === 'single') {
			if (ch === '\\' && next) {
				i++;
			} else if (ch === "'" && next === "'") {
				i++;
			} else if (ch === "'") {
				state = 'code';
			}
		} else if (state === 'double') {
			if (ch === '"' && next === '"') {
				i++;
			} else if (ch === '"') {
				state = 'code';
			}
		} else if (state === 'backtick') {
			if (ch === '`' && next === '`') {
				i++;
			} else if (ch === '`') {
				state = 'code';
			}
		} else if (state === 'lineComment') {
			if (ch === '\n') state = 'code';
		} else if (state === 'blockComment') {
			if (ch === '*' && next === '/') {
				state = 'code';
				i++;
			}
		} else if (state === 'dollar') {
			if (text.startsWith(dollarTag, i)) {
				i += dollarTag.length - 1;
				state = 'code';
			}
		}
	}
	pushSlice(text.length);
	return statements;
}

export function serializeCellValue(value) {
	if (value === null || value === undefined) return null;
	if (typeof value === 'boolean' || typeof value === 'number' || typeof value === 'string') return value;
	if (typeof value === 'bigint') return value.toString();
	if (value instanceof Date) return value.toISOString();
	if (Buffer.isBuffer(value)) return `0x${value.toString('hex')}`;
	try {
		return JSON.stringify(value);
	} catch {
		return String(value);
	}
}

let oracleModulePromise;
async function loadOracleDb() {
	oracleModulePromise ??= import('oracledb').then(m => {
		const mod = m.default || m;
		try {
			if (mod.CLOB && (!Array.isArray(mod.fetchAsString) || !mod.fetchAsString.includes(mod.CLOB))) {
				mod.fetchAsString = [mod.CLOB];
			}
		} catch { /* ignore */ }
		return mod;
	});
	return oracleModulePromise;
}

export function groupCatalogRows(rows, defaultSchema) {
	const bySchema = new Map();
	for (const row of rows) {
		const schema = String(row[0] ?? defaultSchema ?? '');
		const name = String(row[1] ?? '');
		const rawType = String(row[2] ?? 'TABLE').toUpperCase();
		const kind = rawType.includes('VIEW') ? 'view' : 'table';
		if (!bySchema.has(schema)) {
			bySchema.set(schema, []);
		}
		bySchema.get(schema).push({ schema, name, kind });
	}
	return {
		defaultSchema: defaultSchema || '',
		schemas: [...bySchema.entries()].map(([name, tables]) => ({ name, tables }))
	};
}

export async function executeWithDbProfile(profile, sql, maxRows = 1000, params = []) {
	const results = await executeStatementsWithDbProfile(profile, [{ sql, params }], maxRows);
	return results[0];
}

async function executeStatementsWithDbProfile(profile, items, maxRows = 1000) {
	const port = Number(profile.port) || DEFAULT_DB_PORTS[profile.dialect] || 3306;

	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const conn = await mysql.createConnection({
			host: profile.host,
			port,
			user: profile.user,
			password: profile.password,
			database: profile.database || undefined,
			connectTimeout: profile.connectTimeoutMs || 15000,
			rowsAsArray: true,
			ssl: profile.tls?.enabled ? { rejectUnauthorized: profile.tls.rejectUnauthorized !== false } : undefined
		});
		try {
			const results = [];
			for (const item of items) {
				const started = Date.now();
				const [rows, fields] = await conn.query(item.sql, item.params || []);
				const durationMs = Date.now() - started;
				if (!Array.isArray(rows)) {
					results.push({
						kind: 'update',
						columns: [],
						rows: [],
						rowCount: 0,
						affectedRows: Number(rows?.affectedRows ?? 0),
						truncated: false,
						durationMs,
						messages: rows?.info ? [String(rows.info)] : [],
						sql: item.sql
					});
					continue;
				}
				const truncated = rows.length > maxRows;
				const sliced = truncated ? rows.slice(0, maxRows) : rows;
				const columns = (fields || []).map((f, index) => ({
					name: f.name || `col_${index + 1}`,
					typeName: String(f.type ?? ''),
					index
				}));
				results.push({
					kind: 'rows',
					columns,
					rows: sliced.map(row => row.map(serializeCellValue)),
					rowCount: sliced.length,
					truncated,
					durationMs,
					messages: [],
					sql: item.sql
				});
			}
			return results;
		} finally {
			await conn.end().catch(() => undefined);
		}
	}

	if (profile.dialect === 'postgres') {
		const client = new pg.Client({
			host: profile.host,
			port,
			user: profile.user,
			password: profile.password,
			database: profile.database || undefined,
			connectionTimeoutMillis: profile.connectTimeoutMs || 15000,
			ssl: profile.tls?.enabled ? { rejectUnauthorized: profile.tls.rejectUnauthorized !== false } : undefined
		});
		await client.connect();
		try {
			const results = [];
			for (const item of items) {
				const started = Date.now();
				const queryArg = (item.params && item.params.length)
					? { text: item.sql, values: item.params, rowMode: 'array' }
					: { text: item.sql, rowMode: 'array' };
				const rawRes = await client.query(queryArg);
				const result = Array.isArray(rawRes) ? rawRes[rawRes.length - 1] : rawRes;
				const durationMs = Date.now() - started;
				if (!result?.fields || result.fields.length === 0) {
					results.push({
						kind: 'update',
						columns: [],
						rows: [],
						rowCount: 0,
						affectedRows: Number(result?.rowCount ?? 0),
						truncated: false,
						durationMs,
						messages: result?.command ? [`${result.command} (${result.rowCount ?? 0})`] : [],
						sql: item.sql
					});
					continue;
				}
				const truncated = result.rows.length > maxRows;
				const sliced = truncated ? result.rows.slice(0, maxRows) : result.rows;
				const columns = result.fields.map((f, index) => ({
					name: f.name || `col_${index + 1}`,
					typeName: String(f.dataTypeID ?? ''),
					index
				}));
				results.push({
					kind: 'rows',
					columns,
					rows: sliced.map(row => row.map(serializeCellValue)),
					rowCount: sliced.length,
					truncated,
					durationMs,
					messages: [],
					sql: item.sql
				});
			}
			return results;
		} finally {
			await client.end().catch(() => undefined);
		}
	}

	if (profile.dialect === 'oracle') {
		const oracledb = await loadOracleDb();
		const connectString = profile.oracle?.connectString
			|| (profile.oracle?.connectType === 'sid'
				? `(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=${profile.host})(PORT=${port}))(CONNECT_DATA=(SID=${profile.database})))`
				: `${profile.host}:${port}/${profile.database}`);
		const conn = await oracledb.getConnection({
			user: profile.user,
			password: profile.password,
			connectString
		});
		try {
			const results = [];
			for (const item of items) {
				const started = Date.now();
				const cleanedSql = item.sql.replace(/;\s*$/, '');
				const result = await conn.execute(cleanedSql, item.params || [], {
					outFormat: oracledb.OUT_FORMAT_ARRAY,
					maxRows: maxRows + 1,
					autoCommit: item.autoCommit !== false
				});
				const durationMs = Date.now() - started;
				if (!result.metaData || result.metaData.length === 0) {
					results.push({
						kind: 'update',
						columns: [],
						rows: [],
						rowCount: 0,
						affectedRows: Number(result.rowsAffected ?? 0),
						truncated: false,
						durationMs,
						messages: [],
						sql: item.sql
					});
					continue;
				}
				const allRows = result.rows || [];
				const truncated = allRows.length > maxRows;
				const sliced = truncated ? allRows.slice(0, maxRows) : allRows;
				const materializedRows = await Promise.all(sliced.map(async row => Promise.all(row.map(async cell => {
					if (cell && typeof cell === 'object' && typeof cell.getData === 'function') {
						try {
							return serializeCellValue(await cell.getData());
						} catch {
							return null;
						}
					}
					return serializeCellValue(cell);
				}))));
				const columns = result.metaData.map((m, index) => ({
					name: m.name || `col_${index + 1}`,
					typeName: String(m.dbTypeName ?? ''),
					index
				}));
				results.push({
					kind: 'rows',
					columns,
					rows: materializedRows,
					rowCount: materializedRows.length,
					truncated,
					durationMs,
					messages: [],
					sql: item.sql
				});
			}
			return results;
		} finally {
			await conn.close().catch(() => undefined);
		}
	}

	throw new Error(`지원하지 않는 DB 종류입니다: ${profile.dialect}`);
}

export async function testDbProfile(profile) {
	const started = Date.now();
	const probeSql = profile.dialect === 'oracle' ? 'SELECT 1 AS ok FROM DUAL' : 'SELECT 1 AS ok';
	await executeWithDbProfile(profile, probeSql, 1);
	return { ok: true, durationMs: Date.now() - started };
}

function ensureSchemaBucket(bySchema, name) {
	if (!bySchema.has(name)) {
		bySchema.set(name, {
			name,
			tables: [],
			views: [],
			indexes: [],
			sequences: [],
			routines: [],
			others: []
		});
	}
	return bySchema.get(name);
}

function formatBytesText(val) {
	const n = Number(val);
	if (!Number.isFinite(n) || n < 0) return null;
	const units = ['B', 'KB', 'MB', 'GB', 'TB'];
	let size = n;
	let idx = 0;
	while (size >= 1024 && idx < units.length - 1) { size /= 1024; idx++; }
	return `${idx === 0 ? Math.round(size) : size.toFixed(size >= 100 ? 0 : 1)} ${units[idx]}`;
}

function formatCountText(val) {
	if (val === null || val === undefined || val === '') return null;
	const n = Number(val);
	return Number.isFinite(n) ? Math.round(n).toLocaleString() : null;
}

function buildAttributesList(pairs) {
	const out = [];
	for (const [label, value] of pairs) {
		if (value === null || value === undefined) continue;
		const text = typeof value === 'boolean' ? (value ? '예' : '아니오') : String(value).trim();
		if (text) out.push({ label, value: text });
	}
	return out;
}

function pgReferentialAction(code) {
	switch (String(code || '')) {
		case 'a': return 'NO ACTION';
		case 'r': return 'RESTRICT';
		case 'c': return 'CASCADE';
		case 'n': return 'SET NULL';
		case 'd': return 'SET DEFAULT';
		default: return undefined;
	}
}

export async function getDbCatalog(profile) {
	const bySchema = new Map();
	const safeRun = async (sql, params = [], limit = 10000) => {
		try {
			return (await executeWithDbProfile(profile, sql, limit, params)).rows || [];
		} catch {
			return [];
		}
	};

	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const tableRows = await safeRun(
			`SELECT TABLE_SCHEMA, TABLE_NAME, TABLE_TYPE, TABLE_COMMENT
			 FROM INFORMATION_SCHEMA.TABLES
			 WHERE TABLE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
			 ORDER BY TABLE_SCHEMA, TABLE_NAME`
		);
		for (const r of tableRows) {
			const schema = String(r[0] ?? profile.database ?? '');
			const name = String(r[1] ?? '');
			const type = String(r[2] ?? 'BASE TABLE').toUpperCase();
			const comment = r[3] ? String(r[3]) : undefined;
			const bucket = ensureSchemaBucket(bySchema, schema);
			if (type === 'SEQUENCE') {
				bucket.sequences.push({ schema, name, kind: 'sequence', comment });
			} else if (type.includes('VIEW')) {
				bucket.views.push({ schema, name, kind: 'view', comment });
			} else {
				bucket.tables.push({ schema, name, kind: 'table', comment });
			}
		}

		const idxRows = await safeRun(
			`SELECT TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, NON_UNIQUE, COLUMN_NAME
			 FROM INFORMATION_SCHEMA.STATISTICS
			 WHERE TABLE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
			 ORDER BY TABLE_SCHEMA, TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`,
			[],
			20000
		);
		const idxMap = new Map();
		for (const r of idxRows) {
			const schema = String(r[0] ?? '');
			const table = String(r[1] ?? '');
			const name = String(r[2] ?? '');
			if (name === 'PRIMARY') continue;
			const key = `${schema}.${table}.${name}`;
			if (!idxMap.has(key)) {
				idxMap.set(key, { schema, table, name, kind: 'index', unique: Number(r[3]) === 0, columns: [] });
			}
			if (r[4]) idxMap.get(key).columns.push(String(r[4]));
		}
		for (const idx of idxMap.values()) {
			idx.detail = `${idx.table}${idx.unique ? ' · UNIQUE' : ''}`;
			ensureSchemaBucket(bySchema, idx.schema).indexes.push(idx);
		}

		const routineRows = await safeRun(
			`SELECT ROUTINE_SCHEMA, ROUTINE_NAME, ROUTINE_TYPE, DTD_IDENTIFIER, ROUTINE_COMMENT
			 FROM INFORMATION_SCHEMA.ROUTINES
			 WHERE ROUTINE_SCHEMA NOT IN ('information_schema', 'performance_schema', 'mysql', 'sys')
			 ORDER BY ROUTINE_SCHEMA, ROUTINE_NAME`
		);
		for (const r of routineRows) {
			const schema = String(r[0] ?? '');
			const name = String(r[1] ?? '');
			const kind = String(r[2] ?? '').toUpperCase() === 'PROCEDURE' ? 'procedure' : 'function';
			const detail = r[3] ? `→ ${String(r[3])}` : undefined;
			const comment = r[4] ? String(r[4]) : undefined;
			ensureSchemaBucket(bySchema, schema).routines.push({ schema, name, kind, detail, comment });
		}

		return { defaultSchema: profile.database || '', schemas: [...bySchema.values()] };
	}

	if (profile.dialect === 'postgres') {
		const relRows = await safeRun(
			`SELECT n.nspname, c.relname, c.relkind,
			        obj_description(c.oid, 'pg_class') AS comment,
			        CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples END AS est_rows
			 FROM pg_catalog.pg_class c
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND c.relkind = ANY (ARRAY['r','p','v','m','f','S'])
			 ORDER BY n.nspname, c.relname`
		);
		for (const r of relRows) {
			const schema = String(r[0] ?? 'public');
			const name = String(r[1] ?? '');
			const rk = String(r[2] ?? 'r');
			const comment = r[3] ? String(r[3]) : undefined;
			const estimatedRows = r[4] !== null && r[4] !== undefined ? Math.max(0, Math.round(Number(r[4]))) : undefined;
			const bucket = ensureSchemaBucket(bySchema, schema);
			if (rk === 'S') {
				bucket.sequences.push({ schema, name, kind: 'sequence', comment });
			} else if (rk === 'v' || rk === 'm') {
				bucket.views.push({ schema, name, kind: rk === 'm' ? 'materialized-view' : 'view', comment });
			} else {
				bucket.tables.push({ schema, name, kind: 'table', comment, estimatedRows });
			}
		}

		const idxRows = await safeRun(
			`SELECT n.nspname, c.relname AS table_name, i.relname AS index_name, ix.indisunique
			 FROM pg_catalog.pg_index ix
			 JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
			 JOIN pg_catalog.pg_class c ON c.oid = ix.indrelid
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND NOT ix.indisprimary
			 ORDER BY n.nspname, i.relname`
		);
		for (const r of idxRows) {
			const schema = String(r[0] ?? 'public');
			const table = String(r[1] ?? '');
			const name = String(r[2] ?? '');
			const unique = r[3] === true || r[3] === 't' || r[3] === 'true';
			ensureSchemaBucket(bySchema, schema).indexes.push({
				schema,
				table,
				name,
				kind: 'index',
				unique,
				detail: `${table}${unique ? ' · UNIQUE' : ''}`
			});
		}

		const routineRows = await safeRun(
			`SELECT n.nspname, p.proname, p.prokind,
			        pg_catalog.pg_get_function_identity_arguments(p.oid) AS args,
			        obj_description(p.oid, 'pg_proc') AS comment,
			        (SELECT string_agg(format('%I.%I', tn.nspname, t.typname), ', ' ORDER BY a.position)
			           FROM unnest(p.proargtypes) WITH ORDINALITY AS a(type_oid, position)
			           JOIN pg_catalog.pg_type t ON t.oid = a.type_oid
			           JOIN pg_catalog.pg_namespace tn ON tn.oid = t.typnamespace) AS drop_args
			 FROM pg_catalog.pg_proc p
			 JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND p.prokind IN ('f', 'p')
			 ORDER BY n.nspname, p.proname`
		);
		for (const r of routineRows) {
			const schema = String(r[0] ?? 'public');
			const name = String(r[1] ?? '');
			const kind = String(r[2] ?? 'f') === 'p' ? 'procedure' : 'function';
			const detail = r[3] ? `(${String(r[3])})` : '()';
			const comment = r[4] ? String(r[4]) : undefined;
			const dropArguments = r[5] === null || r[5] === undefined ? '' : String(r[5]);
			ensureSchemaBucket(bySchema, schema).routines.push({ schema, name, kind, detail, comment, dropArguments });
		}

		const typeRows = await safeRun(
			`SELECT n.nspname, t.typname, t.typtype
			 FROM pg_catalog.pg_type t
			 JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
			 WHERE n.nspname NOT LIKE 'pg\\_%'
			   AND n.nspname <> 'information_schema'
			   AND t.typtype IN ('e', 'd')
			 ORDER BY n.nspname, t.typname`
		);
		for (const r of typeRows) {
			const schema = String(r[0] ?? 'public');
			const name = String(r[1] ?? '');
			const detail = String(r[2]) === 'e' ? 'ENUM' : 'DOMAIN';
			ensureSchemaBucket(bySchema, schema).others.push({ schema, name, kind: 'type', detail });
		}

		return { defaultSchema: 'public', schemas: [...bySchema.values()] };
	}

	if (profile.dialect === 'oracle') {
		const owner = String(profile.user || '').toUpperCase();
		const objRows = await safeRun(
			`SELECT o.OWNER, o.OBJECT_NAME, o.OBJECT_TYPE, c.COMMENTS, t.NUM_ROWS
			 FROM ALL_OBJECTS o
			 LEFT JOIN ALL_TAB_COMMENTS c ON c.OWNER = o.OWNER AND c.TABLE_NAME = o.OBJECT_NAME
			 LEFT JOIN ALL_TABLES t ON t.OWNER = o.OWNER AND t.TABLE_NAME = o.OBJECT_NAME
			 WHERE o.OWNER = USER
			   AND o.OBJECT_TYPE IN ('TABLE', 'VIEW', 'MATERIALIZED VIEW', 'SEQUENCE', 'FUNCTION', 'PROCEDURE', 'PACKAGE', 'SYNONYM', 'TYPE')
			 ORDER BY o.OWNER, o.OBJECT_TYPE, o.OBJECT_NAME`
		);
		for (const r of objRows) {
			const schema = String(r[0] ?? owner);
			const name = String(r[1] ?? '');
			const type = String(r[2] ?? '').toUpperCase();
			const comment = r[3] ? String(r[3]) : undefined;
			const estimatedRows = r[4] !== null && r[4] !== undefined ? Number(r[4]) : undefined;
			const bucket = ensureSchemaBucket(bySchema, schema);
			if (type === 'TABLE') bucket.tables.push({ schema, name, kind: 'table', comment, estimatedRows });
			else if (type === 'VIEW') bucket.views.push({ schema, name, kind: 'view', comment });
			else if (type === 'MATERIALIZED VIEW') bucket.views.push({ schema, name, kind: 'materialized-view', comment });
			else if (type === 'SEQUENCE') bucket.sequences.push({ schema, name, kind: 'sequence' });
			else if (type === 'FUNCTION') bucket.routines.push({ schema, name, kind: 'function' });
			else if (type === 'PROCEDURE') bucket.routines.push({ schema, name, kind: 'procedure' });
			else if (type === 'PACKAGE') bucket.routines.push({ schema, name, kind: 'package' });
			else if (type === 'SYNONYM') bucket.others.push({ schema, name, kind: 'synonym' });
			else if (type === 'TYPE') bucket.others.push({ schema, name, kind: 'type' });
		}

		const idxRows = await safeRun(
			`SELECT OWNER, TABLE_NAME, INDEX_NAME, UNIQUENESS
			 FROM ALL_INDEXES
			 WHERE OWNER = USER
			 ORDER BY OWNER, INDEX_NAME`
		);
		for (const r of idxRows) {
			const schema = String(r[0] ?? owner);
			const table = String(r[1] ?? '');
			const name = String(r[2] ?? '');
			const unique = String(r[3] ?? '').toUpperCase() === 'UNIQUE';
			ensureSchemaBucket(bySchema, schema).indexes.push({
				schema,
				table,
				name,
				kind: 'index',
				unique,
				detail: `${table}${unique ? ' · UNIQUE' : ''}`
			});
		}

		return { defaultSchema: owner, schemas: [...bySchema.values()] };
	}

	throw new Error(`지원하지 않는 DB 종류입니다: ${profile.dialect}`);
}

export async function getDbColumns(profile, schema, table) {
	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT COLUMN_NAME, COLUMN_TYPE, IS_NULLABLE, COLUMN_KEY, COLUMN_DEFAULT, COLUMN_COMMENT
			 FROM INFORMATION_SCHEMA.COLUMNS
			 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
			 ORDER BY ORDINAL_POSITION`,
			1000,
			[schema, table]
		);
		return res.rows.map(r => ({
			name: String(r[0]),
			typeName: String(r[1]),
			nullable: String(r[2]).toUpperCase() === 'YES',
			isPrimaryKey: String(r[3]) === 'PRI',
			defaultValue: r[4] === null || r[4] === undefined ? undefined : String(r[4]),
			comment: r[5] ? String(r[5]) : undefined
		}));
	}
	if (profile.dialect === 'postgres') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT a.attname,
			        pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
			        NOT a.attnotnull AS is_nullable,
			        COALESCE(pk.is_pk, false) AS is_pk,
			        pg_get_expr(d.adbin, d.adrelid) AS default_value,
			        col_description(c.oid, a.attnum) AS comment
			 FROM pg_catalog.pg_attribute a
			 JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 LEFT JOIN pg_catalog.pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
			 LEFT JOIN LATERAL (
			      SELECT true AS is_pk
			      FROM pg_catalog.pg_index i
			      WHERE i.indrelid = c.oid AND i.indisprimary AND a.attnum = ANY (i.indkey)
			      LIMIT 1
			 ) pk ON true
			 WHERE n.nspname = $1 AND c.relname = $2 AND a.attnum > 0 AND NOT a.attisdropped
			 ORDER BY a.attnum`,
			1000,
			[schema, table]
		);
		return res.rows.map(r => ({
			name: String(r[0]),
			typeName: String(r[1]),
			nullable: r[2] === true || r[2] === 't' || r[2] === 'true',
			isPrimaryKey: r[3] === true || r[3] === 't' || r[3] === 'true',
			defaultValue: r[4] === null || r[4] === undefined ? undefined : String(r[4]),
			comment: r[5] ? String(r[5]) : undefined
		}));
	}
	if (profile.dialect === 'oracle') {
		let res;
		try {
			res = await executeWithDbProfile(
				profile,
				`SELECT c.COLUMN_NAME, c.DATA_TYPE, c.DATA_LENGTH, c.DATA_PRECISION, c.DATA_SCALE,
				        c.NULLABLE, c.DATA_DEFAULT, cc.COMMENTS,
				        CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
				 FROM ALL_TAB_COLUMNS c
				 LEFT JOIN ALL_COL_COMMENTS cc
				   ON cc.OWNER = c.OWNER AND cc.TABLE_NAME = c.TABLE_NAME AND cc.COLUMN_NAME = c.COLUMN_NAME
				 LEFT JOIN (
				   SELECT acc.OWNER, acc.TABLE_NAME, acc.COLUMN_NAME
				   FROM ALL_CONSTRAINTS ac
				   JOIN ALL_CONS_COLUMNS acc ON acc.OWNER = ac.OWNER AND acc.CONSTRAINT_NAME = ac.CONSTRAINT_NAME
				   WHERE ac.CONSTRAINT_TYPE = 'P' AND ac.OWNER = :1 AND ac.TABLE_NAME = :2
				 ) pk ON pk.OWNER = c.OWNER AND pk.TABLE_NAME = c.TABLE_NAME AND pk.COLUMN_NAME = c.COLUMN_NAME
				 WHERE c.OWNER = :3 AND c.TABLE_NAME = :4
				 ORDER BY c.COLUMN_ID`,
				1000,
				[schema, table, schema, table]
			);
		} catch {
			// Fallback without LONG column (DATA_DEFAULT) for older Oracle versions/configs
			res = await executeWithDbProfile(
				profile,
				`SELECT c.COLUMN_NAME, c.DATA_TYPE, c.DATA_LENGTH, c.DATA_PRECISION, c.DATA_SCALE,
				        c.NULLABLE, NULL AS DATA_DEFAULT, cc.COMMENTS,
				        CASE WHEN pk.COLUMN_NAME IS NOT NULL THEN 1 ELSE 0 END AS IS_PK
				 FROM ALL_TAB_COLUMNS c
				 LEFT JOIN ALL_COL_COMMENTS cc
				   ON cc.OWNER = c.OWNER AND cc.TABLE_NAME = c.TABLE_NAME AND cc.COLUMN_NAME = c.COLUMN_NAME
				 LEFT JOIN (
				   SELECT acc.OWNER, acc.TABLE_NAME, acc.COLUMN_NAME
				   FROM ALL_CONSTRAINTS ac
				   JOIN ALL_CONS_COLUMNS acc ON acc.OWNER = ac.OWNER AND acc.CONSTRAINT_NAME = ac.CONSTRAINT_NAME
				   WHERE ac.CONSTRAINT_TYPE = 'P' AND ac.OWNER = :1 AND ac.TABLE_NAME = :2
				 ) pk ON pk.OWNER = c.OWNER AND pk.TABLE_NAME = c.TABLE_NAME AND pk.COLUMN_NAME = c.COLUMN_NAME
				 WHERE c.OWNER = :3 AND c.TABLE_NAME = :4
				 ORDER BY c.COLUMN_ID`,
				1000,
				[schema, table, schema, table]
			);
		}
		return res.rows.map(r => {
			const dt = String(r[1]);
			const len = r[2] !== null && r[2] !== undefined ? Number(r[2]) : null;
			const prec = r[3] !== null && r[3] !== undefined ? Number(r[3]) : null;
			const scale = r[4] !== null && r[4] !== undefined ? Number(r[4]) : null;
			let typeName = dt;
			if (dt === 'NUMBER' && prec) typeName = scale ? `NUMBER(${prec},${scale})` : `NUMBER(${prec})`;
			else if (/CHAR|RAW/.test(dt) && len) typeName = `${dt}(${len})`;
			return {
				name: String(r[0]),
				typeName,
				nullable: String(r[5]).toUpperCase() === 'Y',
				defaultValue: r[6] === null || r[6] === undefined ? undefined : String(r[6]).trim(),
				comment: r[7] ? String(r[7]) : undefined,
				isPrimaryKey: Number(r[8]) === 1
			};
		});
	}
	return [];
}

async function listTableIndexes(profile, schema, table) {
	const byName = new Map();
	const addRow = (name, unique, col) => {
		if (!byName.has(name)) byName.set(name, { schema, table, name, unique, columns: [] });
		if (col) byName.get(name).columns.push(col);
	};
	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT INDEX_NAME, NON_UNIQUE, COLUMN_NAME
			 FROM INFORMATION_SCHEMA.STATISTICS
			 WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?
			 ORDER BY INDEX_NAME, SEQ_IN_INDEX`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), Number(r[1]) === 0, r[2] ? String(r[2]) : '(식)');
	} else if (profile.dialect === 'postgres') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT i.relname, ix.indisunique,
			        COALESCE(a.attname, pg_get_indexdef(ix.indexrelid, k.ord::int, true))
			 FROM pg_catalog.pg_index ix
			 JOIN pg_catalog.pg_class i ON i.oid = ix.indexrelid
			 JOIN pg_catalog.pg_class c ON c.oid = ix.indrelid
			 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
			 CROSS JOIN LATERAL unnest(ix.indkey) WITH ORDINALITY AS k(attnum, ord)
			 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
			 WHERE n.nspname = $1 AND c.relname = $2
			 ORDER BY i.relname, k.ord`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), r[1] === true || r[1] === 't', r[2] ? String(r[2]) : '(식)');
	} else if (profile.dialect === 'oracle') {
		const res = await executeWithDbProfile(
			profile,
			`SELECT i.INDEX_NAME, i.UNIQUENESS, c.COLUMN_NAME
			 FROM ALL_INDEXES i
			 JOIN ALL_IND_COLUMNS c ON c.INDEX_OWNER = i.OWNER AND c.INDEX_NAME = i.INDEX_NAME
			 WHERE i.TABLE_OWNER = :1 AND i.TABLE_NAME = :2
			 ORDER BY i.INDEX_NAME, c.COLUMN_POSITION`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]).toUpperCase() === 'UNIQUE', r[2] ? String(r[2]) : '(식)');
	}
	return [...byName.values()];
}

async function listTableForeignKeys(profile, schema, table, direction = 'outgoing') {
	const byKey = new Map();
	const addRow = (name, s, t, col, rs, rt, rcol, onDel, onUpd) => {
		const key = `${s}.${t}.${name}`;
		if (!byKey.has(key)) {
			byKey.set(key, { name, schema: s, table: t, columns: [], referencedSchema: rs, referencedTable: rt, referencedColumns: [], onDelete: onDel, onUpdate: onUpd });
		}
		if (col) byKey.get(key).columns.push(col);
		if (rcol) byKey.get(key).referencedColumns.push(rcol);
	};
	if (profile.dialect === 'mysql' || profile.dialect === 'mariadb') {
		const where = direction === 'outgoing' ? 'k.TABLE_SCHEMA = ? AND k.TABLE_NAME = ?' : 'k.REFERENCED_TABLE_SCHEMA = ? AND k.REFERENCED_TABLE_NAME = ?';
		const res = await executeWithDbProfile(
			profile,
			`SELECT k.CONSTRAINT_NAME, k.TABLE_SCHEMA, k.TABLE_NAME, k.COLUMN_NAME,
			        k.REFERENCED_TABLE_SCHEMA, k.REFERENCED_TABLE_NAME, k.REFERENCED_COLUMN_NAME,
			        r.DELETE_RULE, r.UPDATE_RULE
			 FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE k
			 JOIN INFORMATION_SCHEMA.REFERENTIAL_CONSTRAINTS r
			   ON r.CONSTRAINT_SCHEMA = k.CONSTRAINT_SCHEMA AND r.CONSTRAINT_NAME = k.CONSTRAINT_NAME AND r.TABLE_NAME = k.TABLE_NAME
			 WHERE k.REFERENCED_TABLE_NAME IS NOT NULL AND ${where}
			 ORDER BY k.CONSTRAINT_NAME, k.ORDINAL_POSITION`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]), String(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''), String(r[6] || ''), r[7] ? String(r[7]) : undefined, r[8] ? String(r[8]) : undefined);
	} else if (profile.dialect === 'postgres') {
		const where = direction === 'outgoing' ? 'ns.nspname = $1 AND cl.relname = $2' : 'fns.nspname = $1 AND fcl.relname = $2';
		const res = await executeWithDbProfile(
			profile,
			`SELECT con.conname, ns.nspname, cl.relname, a.attname, fns.nspname, fcl.relname, fa.attname, con.confdeltype, con.confupdtype
			 FROM pg_catalog.pg_constraint con
			 JOIN pg_catalog.pg_class cl ON cl.oid = con.conrelid
			 JOIN pg_catalog.pg_namespace ns ON ns.oid = cl.relnamespace
			 JOIN pg_catalog.pg_class fcl ON fcl.oid = con.confrelid
			 JOIN pg_catalog.pg_namespace fns ON fns.oid = fcl.relnamespace
			 CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS k(src_attnum, ref_attnum, ord)
			 LEFT JOIN pg_catalog.pg_attribute a ON a.attrelid = cl.oid AND a.attnum = k.src_attnum
			 LEFT JOIN pg_catalog.pg_attribute fa ON fa.attrelid = fcl.oid AND fa.attnum = k.ref_attnum
			 WHERE con.contype = 'f' AND ${where}
			 ORDER BY con.conname, k.ord`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]), String(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''), String(r[6] || ''), pgReferentialAction(r[7]), pgReferentialAction(r[8]));
	} else if (profile.dialect === 'oracle') {
		const where = direction === 'outgoing' ? 'c.OWNER = :1 AND c.TABLE_NAME = :2' : 'rc.OWNER = :1 AND rc.TABLE_NAME = :2';
		const res = await executeWithDbProfile(
			profile,
			`SELECT c.CONSTRAINT_NAME, c.OWNER, c.TABLE_NAME, cc.COLUMN_NAME, rc.OWNER, rc.TABLE_NAME, rcc.COLUMN_NAME, c.DELETE_RULE
			 FROM ALL_CONSTRAINTS c
			 JOIN ALL_CONS_COLUMNS cc ON cc.OWNER = c.OWNER AND cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
			 JOIN ALL_CONSTRAINTS rc ON rc.OWNER = c.R_OWNER AND rc.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME
			 JOIN ALL_CONS_COLUMNS rcc ON rcc.OWNER = rc.OWNER AND rcc.CONSTRAINT_NAME = rc.CONSTRAINT_NAME AND rcc.POSITION = cc.POSITION
			 WHERE c.CONSTRAINT_TYPE = 'R' AND ${where}
			 ORDER BY c.CONSTRAINT_NAME, cc.POSITION`,
			1000,
			[schema, table]
		);
		for (const r of res.rows) addRow(String(r[0]), String(r[1]), String(r[2]), String(r[3] || ''), String(r[4] || ''), String(r[5] || ''), String(r[6] || ''), r[7] ? String(r[7]) : undefined, undefined);
	}
	return [...byKey.values()];
}

export async function extractObjectDdl(profile, ref) {
	const dialect = profile.dialect;
	const { kind, schema, name } = ref;

	if (dialect === 'mysql' || dialect === 'mariadb') {
		if (kind === 'index') {
			const indexes = ref.table ? await listTableIndexes(profile, schema, ref.table) : [];
			const found = indexes.find(i => i.name.toLowerCase() === name.toLowerCase());
			if (found && found.columns.length) {
				const cols = found.columns.map(c => quoteIdentifier(c, dialect)).join(', ');
				return { ddl: `CREATE ${found.unique ? 'UNIQUE ' : ''}INDEX ${quoteIdentifier(found.name, dialect)} ON ${quoteQualified(schema, found.table, dialect)} (${cols});`, approximate: false };
			}
			return { ddl: `-- 인덱스(${name})의 DDL을 생성할 수 없습니다.`, approximate: true };
		}
		const kwMap = { table: 'TABLE', view: 'VIEW', sequence: 'SEQUENCE', function: 'FUNCTION', procedure: 'PROCEDURE' };
		const kw = kwMap[kind];
		if (kw) {
			try {
				const res = await executeWithDbProfile(profile, `SHOW CREATE ${kw} ${quoteQualified(schema, name, dialect)}`, 10);
				const row = res.rows[0];
				if (row) {
					const colIdx = res.columns.findIndex(c => /^create/i.test(c.name));
					const raw = colIdx !== -1 ? row[colIdx] : row[row.length - 1];
					if (raw) {
						const text = String(raw).trim();
						return { ddl: text.endsWith(';') ? text : `${text};`, approximate: false };
					}
				}
			} catch { /* fall through */ }
		}
		if (kind === 'table') {
			const [cols, idxs, fks] = await Promise.all([
				getDbColumns(profile, schema, name).catch(() => []),
				listTableIndexes(profile, schema, name).catch(() => []),
				listTableForeignKeys(profile, schema, name, 'outgoing').catch(() => [])
			]);
			return { ddl: buildApproximateTableDdl(ref, cols, idxs, fks, dialect), approximate: true };
		}
		return { ddl: '', approximate: true };
	}

	if (dialect === 'postgres') {
		if (kind === 'index') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT pg_get_indexdef(c.oid)
				 FROM pg_catalog.pg_class c
				 JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
				 WHERE n.nspname = $1 AND c.relname = $2 AND c.relkind IN ('i', 'I')`,
				10,
				[schema, name]
			);
			const def = res.rows[0]?.[0] ? String(res.rows[0][0]).trim() : '';
			return { ddl: def ? (def.endsWith(';') ? def : `${def};`) : '', approximate: false };
		}
		if (kind === 'view' || kind === 'materialized-view') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT pg_get_viewdef(format('%I.%I', $1::text, $2::text)::regclass, true)`,
				10,
				[schema, name]
			);
			const body = res.rows[0]?.[0] ? String(res.rows[0][0]).trim().replace(/;+$/, '') : '';
			const prefix = kind === 'materialized-view' ? 'CREATE MATERIALIZED VIEW' : 'CREATE OR REPLACE VIEW';
			return { ddl: body ? `${prefix} ${quoteQualified(schema, name, dialect)} AS\n${body};` : '', approximate: false };
		}
		if (kind === 'sequence') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT start_value, increment_by, min_value, max_value, cache_size, cycle
				 FROM pg_catalog.pg_sequences
				 WHERE schemaname = $1 AND sequencename = $2`,
				10,
				[schema, name]
			);
			const r = res.rows[0];
			if (r) {
				const parts = [`CREATE SEQUENCE ${quoteQualified(schema, name, dialect)}`];
				if (r[1] !== null) parts.push(`  INCREMENT BY ${r[1]}`);
				if (r[2] !== null) parts.push(`  MINVALUE ${r[2]}`);
				if (r[3] !== null) parts.push(`  MAXVALUE ${r[3]}`);
				if (r[0] !== null) parts.push(`  START WITH ${r[0]}`);
				if (r[4] !== null) parts.push(`  CACHE ${r[4]}`);
				parts.push(r[5] === true || r[5] === 't' ? '  CYCLE;' : '  NO CYCLE;');
				return { ddl: parts.join('\n'), approximate: true };
			}
			return { ddl: `CREATE SEQUENCE ${quoteQualified(schema, name, dialect)};`, approximate: true };
		}
		if (kind === 'function' || kind === 'procedure') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT pg_get_functiondef(p.oid)
				 FROM pg_catalog.pg_proc p
				 JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
				 WHERE n.nspname = $1 AND p.proname = $2
				 ORDER BY p.oid`,
				20,
				[schema, name]
			);
			const defs = res.rows.map(r => (r[0] ? String(r[0]).trim() : '')).filter(Boolean).map(d => (d.endsWith(';') ? d : `${d};`));
			return { ddl: defs.join('\n\n'), approximate: false };
		}
		if (kind === 'table') {
			const [cols, idxs, fks] = await Promise.all([
				getDbColumns(profile, schema, name).catch(() => []),
				listTableIndexes(profile, schema, name).catch(() => []),
				listTableForeignKeys(profile, schema, name, 'outgoing').catch(() => [])
			]);
			return { ddl: buildApproximateTableDdl(ref, cols, idxs, fks, dialect), approximate: true };
		}
		return { ddl: '', approximate: true };
	}

	if (dialect === 'oracle') {
		const metaTypeMap = {
			table: 'TABLE',
			view: 'VIEW',
			'materialized-view': 'MATERIALIZED_VIEW',
			index: 'INDEX',
			sequence: 'SEQUENCE',
			function: 'FUNCTION',
			procedure: 'PROCEDURE',
			package: 'PACKAGE',
			synonym: 'SYNONYM',
			type: 'TYPE'
		};
		const metaType = metaTypeMap[kind];
		if (metaType) {
			try {
				const res = await executeWithDbProfile(
					profile,
					`SELECT DBMS_METADATA.GET_DDL(:1, :2, :3) FROM DUAL`,
					10,
					[metaType, name, schema]
				);
				const raw = res.rows[0]?.[0] ? String(res.rows[0][0]).trim() : '';
				if (raw && raw !== '{}' && raw !== '[object Object]') {
					return { ddl: raw.endsWith(';') ? raw : `${raw};`, approximate: false };
				}
			} catch { /* fallback to data dictionary queries below */ }
		}
		if (kind === 'table') {
			const [cols, idxs, fks] = await Promise.all([
				getDbColumns(profile, schema, name).catch(() => []),
				listTableIndexes(profile, schema, name).catch(() => []),
				listTableForeignKeys(profile, schema, name, 'outgoing').catch(() => [])
			]);
			return { ddl: buildApproximateTableDdl(ref, cols, idxs, fks, dialect), approximate: true };
		}
		if (kind === 'view') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT TEXT FROM ALL_VIEWS WHERE OWNER = :1 AND VIEW_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] }));
			const body = res.rows[0]?.[0] ? String(res.rows[0][0]).trim().replace(/;+$/, '') : '';
			if (body) return { ddl: `CREATE OR REPLACE VIEW ${quoteQualified(schema, name, dialect)} AS\n${body};`, approximate: true };
		}
		if (kind === 'materialized-view') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT QUERY FROM ALL_MVIEWS WHERE OWNER = :1 AND MVIEW_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] }));
			const body = res.rows[0]?.[0] ? String(res.rows[0][0]).trim().replace(/;+$/, '') : '';
			if (body) return { ddl: `CREATE MATERIALIZED VIEW ${quoteQualified(schema, name, dialect)} AS\n${body};`, approximate: true };
		}
		if (kind === 'index') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT i.TABLE_OWNER, i.TABLE_NAME, i.UNIQUENESS, c.COLUMN_NAME
				 FROM ALL_INDEXES i
				 JOIN ALL_IND_COLUMNS c ON c.INDEX_OWNER = i.OWNER AND c.INDEX_NAME = i.INDEX_NAME
				 WHERE i.OWNER = :1 AND i.INDEX_NAME = :2
				 ORDER BY c.COLUMN_POSITION`,
				200,
				[schema, name]
			).catch(() => ({ rows: [] }));
			if (res.rows.length) {
				const tOwner = String(res.rows[0][0] || schema);
				const tName = String(res.rows[0][1] || ref.table || '');
				const unique = String(res.rows[0][2] || '').toUpperCase() === 'UNIQUE';
				const cols = res.rows.map(r => quoteIdentifier(String(r[3]), dialect)).join(', ');
				return { ddl: `CREATE ${unique ? 'UNIQUE ' : ''}INDEX ${quoteQualified(schema, name, dialect)} ON ${quoteQualified(tOwner, tName, dialect)} (${cols});`, approximate: true };
			}
		}
		if (kind === 'sequence') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT MIN_VALUE, MAX_VALUE, INCREMENT_BY, CYCLE_FLAG, CACHE_SIZE, LAST_NUMBER
				 FROM ALL_SEQUENCES WHERE SEQUENCE_OWNER = :1 AND SEQUENCE_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] }));
			const r = res.rows[0];
			if (r) {
				const parts = [`CREATE SEQUENCE ${quoteQualified(schema, name, dialect)}`];
				if (r[2] !== null && r[2] !== undefined) parts.push(`  INCREMENT BY ${r[2]}`);
				if (r[0] !== null && r[0] !== undefined) parts.push(`  MINVALUE ${r[0]}`);
				if (r[1] !== null && r[1] !== undefined) parts.push(`  MAXVALUE ${r[1]}`);
				if (r[5] !== null && r[5] !== undefined) parts.push(`  START WITH ${r[5]}`);
				if (Number(r[4]) > 0) parts.push(`  CACHE ${r[4]}`);
				else parts.push('  NOCACHE');
				parts.push(String(r[3]).toUpperCase() === 'Y' ? '  CYCLE;' : '  NOCYCLE;');
				return { ddl: parts.join('\n'), approximate: true };
			}
		}
		if (kind === 'function' || kind === 'procedure' || kind === 'package' || kind === 'type') {
			const srcType = kind.toUpperCase();
			const res = await executeWithDbProfile(
				profile,
				`SELECT TEXT FROM ALL_SOURCE WHERE OWNER = :1 AND NAME = :2 AND TYPE IN (:3, :4) ORDER BY TYPE, LINE`,
				5000,
				[schema, name, srcType, `${srcType} BODY`]
			).catch(() => ({ rows: [] }));
			if (res.rows.length) {
				const src = res.rows.map(r => String(r[0] ?? '')).join('').trim();
				if (src) return { ddl: `CREATE OR REPLACE ${src}`, approximate: true };
			}
		}
		if (kind === 'synonym') {
			const res = await executeWithDbProfile(
				profile,
				`SELECT TABLE_OWNER, TABLE_NAME, DB_LINK FROM ALL_SYNONYMS WHERE OWNER = :1 AND SYNONYM_NAME = :2`,
				1,
				[schema, name]
			).catch(() => ({ rows: [] }));
			const r = res.rows[0];
			if (r) {
				const target = `${quoteQualified(String(r[0] || ''), String(r[1] || ''), dialect)}${r[2] ? `@${r[2]}` : ''}`;
				return { ddl: `CREATE OR REPLACE SYNONYM ${quoteQualified(schema, name, dialect)} FOR ${target};`, approximate: true };
			}
		}
		return { ddl: '', approximate: true };
	}

	return { ddl: '', approximate: true };
}

export async function extractDbObjectsDdl(profile, refs = []) {
	if (!Array.isArray(refs) || !refs.length) {
		throw new Error('DDL을 추출할 객체를 선택하세요.');
	}
	const chunks = [];
	let anyApproximate = false;
	for (const ref of refs) {
		const { ddl, approximate } = await extractObjectDdl(profile, ref);
		if (approximate) anyApproximate = true;
		const header = `-- [${String(ref.kind || 'object').toUpperCase()}] ${ref.schema ? `${ref.schema}.` : ''}${ref.name}${approximate ? ' (근사 DDL)' : ''}`;
		chunks.push(`${header}\n${ddl || '-- DDL을 조회할 수 없습니다.'}`);
	}
	return { ddl: chunks.join('\n\n'), count: refs.length, approximate: anyApproximate };
}

export async function dropDbObjects(profile, refs = []) {
	if (profile.readOnly) {
		throw new Error('읽기 전용 연결에서는 객체를 삭제할 수 없습니다.');
	}
	if (!Array.isArray(refs) || !refs.length) {
		throw new Error('삭제할 객체를 선택하세요.');
	}
	const sqls = [];
	for (const ref of refs) {
		const stmt = buildDropObjectSql(ref, profile.dialect);
		if (!stmt) {
			throw new Error(`삭제 SQL을 생성할 수 없는 객체입니다: ${ref.kind} ${ref.name}`);
		}
		sqls.push(stmt);
	}
	await executeStatementsWithDbProfile(profile, sqls.map(sql => ({ sql, params: [] })), 10);
	return { ok: true, dropped: sqls.length, sqls };
}

export async function getDbObjectDetail(profile, ref) {
	const dialect = profile.dialect;
	const { kind, schema, name } = ref;
	const isRelation = kind === 'table' || kind === 'view' || kind === 'materialized-view';
	const notes = [];
	const detail = {
		ref,
		dialect,
		attributes: [],
		columns: undefined,
		indexes: undefined,
		foreignKeys: undefined,
		referencedBy: undefined,
		definition: '',
		definitionIsApproximate: false,
		notes
	};

	if (isRelation) {
		try { detail.columns = await getDbColumns(profile, schema, name); } catch (e) { notes.push(`컬럼 조회 실패: ${e.message}`); }
		try { detail.indexes = await listTableIndexes(profile, schema, name); } catch { notes.push('인덱스 정보를 읽지 못했습니다.'); }
		try {
			detail.foreignKeys = await listTableForeignKeys(profile, schema, name, 'outgoing');
			detail.referencedBy = await listTableForeignKeys(profile, schema, name, 'incoming');
		} catch { notes.push('외래 키 정보를 읽지 못했습니다.'); }
	}

	// Attributes
	try {
		if (dialect === 'mysql' || dialect === 'mariadb') {
			if (isRelation) {
				const res = await executeWithDbProfile(
					profile,
					`SELECT ENGINE, TABLE_ROWS, DATA_LENGTH, INDEX_LENGTH, TABLE_COLLATION, CREATE_TIME, UPDATE_TIME, TABLE_COMMENT
					 FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?`,
					1,
					[schema, name]
				);
				const r = res.rows[0];
				if (r) {
					detail.attributes = buildAttributesList([
						['엔진', r[0]], ['예상 행 수', formatCountText(r[1])], ['데이터 크기', formatBytesText(r[2])],
						['인덱스 크기', formatBytesText(r[3])], ['콜레이션', r[4]], ['생성', r[5]], ['마지막 변경', r[6]], ['코멘트', r[7]]
					]);
				}
			} else if (kind === 'function' || kind === 'procedure') {
				const res = await executeWithDbProfile(
					profile,
					`SELECT ROUTINE_TYPE, DTD_IDENTIFIER, IS_DETERMINISTIC, SECURITY_TYPE, CREATED, LAST_ALTERED
					 FROM INFORMATION_SCHEMA.ROUTINES WHERE ROUTINE_SCHEMA = ? AND ROUTINE_NAME = ?`,
					1,
					[schema, name]
				);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['종류', r[0]], ['반환 타입', r[1]], ['결정적', r[2]], ['보안', r[3]], ['생성', r[4]], ['수정', r[5]]]);
			}
		} else if (dialect === 'postgres') {
			if (kind === 'sequence') {
				const res = await executeWithDbProfile(profile, `SELECT last_value, start_value, increment_by, min_value, max_value, cache_size, cycle FROM pg_catalog.pg_sequences WHERE schemaname = $1 AND sequencename = $2`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['마지막 값', r[0]], ['시작값', r[1]], ['증가치', r[2]], ['최솟값', r[3]], ['최댓값', r[4]], ['캐시', r[5]], ['순환', r[6]]]);
			} else if (kind === 'function' || kind === 'procedure') {
				const res = await executeWithDbProfile(profile, `SELECT pg_get_function_result(p.oid), l.lanname, pg_get_userbyid(p.proowner) FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace JOIN pg_catalog.pg_language l ON l.oid = p.prolang WHERE n.nspname = $1 AND p.proname = $2 LIMIT 1`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['반환 타입', r[0]], ['언어', r[1]], ['소유자', r[2]]]);
			} else {
				const res = await executeWithDbProfile(profile, `SELECT pg_get_userbyid(c.relowner), pg_size_pretty(pg_total_relation_size(c.oid)), CASE WHEN c.reltuples < 0 THEN NULL ELSE c.reltuples END, COALESCE(t.spcname, 'pg_default') FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_catalog.pg_tablespace t ON t.oid = c.reltablespace WHERE n.nspname = $1 AND c.relname = $2`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['소유자', r[0]], ['전체 크기', r[1]], ['예상 행 수', formatCountText(r[2])], ['테이블스페이스', r[3]]]);
			}
		} else if (dialect === 'oracle') {
			if (kind === 'sequence') {
				const res = await executeWithDbProfile(profile, `SELECT LAST_NUMBER, MIN_VALUE, MAX_VALUE, INCREMENT_BY, CYCLE_FLAG, CACHE_SIZE FROM ALL_SEQUENCES WHERE SEQUENCE_OWNER = :1 AND SEQUENCE_NAME = :2`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) detail.attributes = buildAttributesList([['다음 값', r[0]], ['최솟값', r[1]], ['최댓값', r[2]], ['증가치', r[3]], ['순환', r[4]], ['캐시', r[5]]]);
			} else {
				const attrs = [];
				if (kind === 'table' || kind === 'materialized-view') {
					const tRes = await executeWithDbProfile(profile, `SELECT TABLESPACE_NAME, NUM_ROWS, LAST_ANALYZED, PARTITIONED, TEMPORARY FROM ALL_TABLES WHERE OWNER = :1 AND TABLE_NAME = :2`, 1, [schema, name]).catch(() => ({ rows: [] }));
					const tr = tRes.rows[0];
					if (tr) {
						attrs.push(...buildAttributesList([['테이블스페이스', tr[0]], ['통계상 행 수', formatCountText(tr[1])], ['마지막 분석', tr[2]], ['파티션', tr[3]], ['임시 테이블', tr[4]]]));
					}
				}
				const res = await executeWithDbProfile(profile, `SELECT OBJECT_TYPE, STATUS, CREATED, LAST_DDL_TIME FROM ALL_OBJECTS WHERE OWNER = :1 AND OBJECT_NAME = :2 AND ROWNUM = 1`, 1, [schema, name]);
				const r = res.rows[0];
				if (r) attrs.push(...buildAttributesList([['종류', r[0]], ['상태', r[1]], ['생성', r[2]], ['마지막 DDL', r[3]]]));
				detail.attributes = attrs;
			}
		}
	} catch { /* optional attributes */ }

	try {
		const { ddl, approximate } = await extractObjectDdl(profile, ref);
		detail.definition = ddl || '';
		detail.definitionIsApproximate = Boolean(approximate);
	} catch (e) {
		notes.push(`DDL 조회 실패: ${e.message}`);
	}

	return detail;
}

export async function explainDbQuery(profile, sql, analyze = false) {
	const stmts = splitSqlStatements(sql);
	if (!stmts.length) throw new Error('실행 계획을 볼 SQL을 입력하세요.');
	const target = stmts[0].replace(/[\s;]+$/, '');
	if (analyze && profile.readOnly && isDestructiveOrWriteSql(target)) {
		throw new Error('읽기 전용 연결에서는 데이터 변경 구문의 EXPLAIN ANALYZE를 실행할 수 없습니다.');
	}
	const dialect = profile.dialect;
	if (dialect === 'mysql' || dialect === 'mariadb') {
		const prefix = analyze ? 'EXPLAIN ANALYZE' : 'EXPLAIN';
		const res = await executeWithDbProfile(profile, `${prefix} ${target}`, 500);
		if (res.columns.length === 1) {
			return { text: res.rows.map(r => String(r[0] ?? '')).join('\n'), sql: target };
		}
		return { result: res, sql: target };
	}
	if (dialect === 'postgres') {
		const flags = analyze
			? '(ANALYZE, BUFFERS, VERBOSE, COSTS, FORMAT TEXT)'
			: '(VERBOSE, COSTS, FORMAT TEXT)';
		const res = await executeWithDbProfile(profile, `EXPLAIN ${flags} ${target}`, 1000);
		return { text: res.rows.map(r => String(r[0] ?? '')).join('\n'), sql: target };
	}
	if (dialect === 'oracle') {
		const results = await executeStatementsWithDbProfile(profile, [
			{ sql: `EXPLAIN PLAN FOR ${target}`, params: [], autoCommit: false },
			{ sql: 'SELECT PLAN_TABLE_OUTPUT FROM TABLE(DBMS_XPLAN.DISPLAY())', params: [], autoCommit: false }
		], 1000);
		const planRes = results[1];
		return {
			text: (planRes?.rows || []).map(r => String(r[0] ?? '')).join('\n'),
			note: analyze ? 'Oracle은 실제 실행 통계(ANALYZE) 대신 예상 실행 계획을 표시합니다.' : undefined,
			sql: target
		};
	}
	throw new Error(`지원하지 않는 DB 종류입니다: ${dialect}`);
}

export async function runDbQuery(profile, sql, maxRows = 1000) {
	const statements = splitSqlStatements(sql);
	if (!statements.length) throw new Error('실행할 SQL을 입력하세요.');
	if (profile.readOnly && statements.some(stmt => isDestructiveOrWriteSql(stmt))) {
		throw new Error('읽기 전용 연결에서는 데이터 변경 구문을 실행할 수 없습니다.');
	}
	const limit = Math.max(1, Math.min(50000, Number.parseInt(String(maxRows ?? 1000), 10) || 1000));
	if (statements.length === 1) {
		return executeWithDbProfile(profile, statements[0], limit);
	}
	const started = Date.now();
	const results = await executeStatementsWithDbProfile(
		profile,
		statements.map(stmt => ({ sql: stmt, params: [] })),
		limit
	);
	const primary = [...results].reverse().find(r => r.kind === 'rows') || results[results.length - 1];
	return {
		...primary,
		kind: 'multi',
		results,
		durationMs: Date.now() - started,
		sql: String(sql || '').trim()
	};
}
