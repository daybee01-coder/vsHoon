// SQL context-aware autocomplete engine for Htools DBConn (mirrors vs Hoon vshoon-dbconn dictionaries & ranking).

export const COMMON_KEYWORDS = [
	'SELECT', 'FROM', 'WHERE', 'GROUP BY', 'ORDER BY', 'HAVING', 'LIMIT',
	'OFFSET', 'DISTINCT', 'AS', 'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'BETWEEN',
	'LIKE', 'IS NULL', 'IS NOT NULL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END',
	'JOIN', 'INNER JOIN', 'LEFT JOIN', 'RIGHT JOIN', 'FULL OUTER JOIN',
	'CROSS JOIN', 'ON', 'USING', 'UNION', 'UNION ALL', 'INTERSECT', 'EXCEPT',
	'WITH', 'INSERT INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE FROM', 'MERGE',
	'CREATE TABLE', 'CREATE INDEX', 'CREATE VIEW', 'ALTER TABLE', 'DROP TABLE',
	'TRUNCATE TABLE', 'PRIMARY KEY', 'FOREIGN KEY', 'REFERENCES', 'UNIQUE',
	'DEFAULT', 'CHECK', 'CONSTRAINT', 'CASCADE', 'ASC', 'DESC', 'ALL', 'ANY',
	'COMMIT', 'ROLLBACK', 'SAVEPOINT', 'EXPLAIN', 'OVER', 'PARTITION BY'
];

export const COMMON_FUNCTIONS = [
	'COUNT', 'SUM', 'AVG', 'MIN', 'MAX', 'COALESCE', 'NULLIF', 'CAST', 'ABS',
	'ROUND', 'CEIL', 'FLOOR', 'LENGTH', 'LOWER', 'UPPER', 'TRIM', 'LTRIM',
	'RTRIM', 'SUBSTRING', 'REPLACE', 'CONCAT', 'ROW_NUMBER', 'RANK',
	'DENSE_RANK', 'LAG', 'LEAD', 'FIRST_VALUE', 'LAST_VALUE', 'NTILE'
];

const DIALECT_KEYWORDS = {
	mysql: [
		'LIMIT', 'AUTO_INCREMENT', 'ENGINE', 'CHARACTER SET', 'COLLATE',
		'ON DUPLICATE KEY UPDATE', 'SHOW TABLES', 'SHOW DATABASES',
		'DESCRIBE', 'STRAIGHT_JOIN', 'FORCE INDEX', 'USE INDEX'
	],
	mariadb: [
		'LIMIT', 'AUTO_INCREMENT', 'ENGINE', 'CHARACTER SET', 'COLLATE',
		'ON DUPLICATE KEY UPDATE', 'RETURNING', 'SHOW TABLES',
		'SHOW DATABASES', 'DESCRIBE', 'STRAIGHT_JOIN'
	],
	postgres: [
		'RETURNING', 'ON CONFLICT', 'DO NOTHING', 'DO UPDATE SET',
		'ILIKE', 'SIMILAR TO', 'LATERAL', 'DISTINCT ON', 'ARRAY',
		'JSONB_BUILD_OBJECT', 'GENERATE_SERIES', 'MATERIALIZED',
		'FOR UPDATE SKIP LOCKED', 'TABLESAMPLE'
	],
	oracle: [
		'DUAL', 'ROWNUM', 'ROWID', 'CONNECT BY', 'START WITH', 'PRIOR',
		'FETCH FIRST', 'ROWS ONLY', 'NVL', 'NVL2', 'DECODE', 'SYSDATE',
		'SYSTIMESTAMP', 'TO_DATE', 'TO_CHAR', 'TO_NUMBER', 'MERGE INTO',
		'PARTITION BY', 'PIVOT', 'UNPIVOT', 'MINUS'
	]
};

const DIALECT_FUNCTIONS = {
	mysql: ['NOW', 'CURDATE', 'DATE_FORMAT', 'DATE_ADD', 'DATE_SUB', 'DATEDIFF', 'IFNULL', 'IF', 'GROUP_CONCAT', 'JSON_EXTRACT', 'UNIX_TIMESTAMP'],
	mariadb: ['NOW', 'CURDATE', 'DATE_FORMAT', 'DATE_ADD', 'DATE_SUB', 'DATEDIFF', 'IFNULL', 'IF', 'GROUP_CONCAT', 'JSON_VALUE', 'UNIX_TIMESTAMP'],
	postgres: ['NOW', 'CURRENT_DATE', 'CURRENT_TIMESTAMP', 'DATE_TRUNC', 'AGE', 'EXTRACT', 'STRING_AGG', 'ARRAY_AGG', 'JSONB_AGG', 'TO_CHAR', 'TO_TIMESTAMP', 'GEN_RANDOM_UUID', 'SPLIT_PART'],
	oracle: ['SYSDATE', 'SYSTIMESTAMP', 'ADD_MONTHS', 'MONTHS_BETWEEN', 'LAST_DAY', 'TRUNC', 'LISTAGG', 'REGEXP_SUBSTR', 'REGEXP_REPLACE', 'INSTR', 'SUBSTR', 'TO_CHAR', 'TO_DATE']
};

const RESERVED_AFTER_TABLE = new Set([
	'WHERE', 'JOIN', 'INNER', 'LEFT', 'RIGHT', 'FULL', 'CROSS', 'OUTER',
	'ON', 'USING', 'GROUP', 'ORDER', 'HAVING', 'LIMIT', 'OFFSET', 'UNION',
	'INTERSECT', 'EXCEPT', 'SET', 'VALUES', 'INTO', 'RETURNING', 'FETCH',
	'FOR', 'WINDOW', 'AND', 'OR', 'AS', 'SELECT', 'FROM'
]);

function dedupe(arr) {
	return [...new Set(arr)];
}

export function keywordsForDialect(dialect = 'postgres') {
	return dedupe([...COMMON_KEYWORDS, ...(DIALECT_KEYWORDS[dialect] || [])]);
}

export function functionsForDialect(dialect = 'postgres') {
	return dedupe([...COMMON_FUNCTIONS, ...(DIALECT_FUNCTIONS[dialect] || [])]);
}

function unquoteIdent(raw) {
	if (!raw) return '';
	const t = raw.trim();
	if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith('`') && t.endsWith('`'))) {
		return t.slice(1, -1);
	}
	return t;
}

/**
 * Extracts the semicolon-delimited statement containing `cursor`, respecting quotes and comments,
 * and reports whether `cursor` is inside a string literal or comment.
 */
export function extractCurrentStatement(sql, cursor) {
	const text = String(sql || '');
	const pos = Math.max(0, Math.min(Number(cursor) || 0, text.length));
	let stmtStart = 0;
	let stmtEnd = text.length;
	let state = 'code'; // 'code' | 'single' | 'double' | 'lineComment' | 'blockComment'
	let cursorState = 'code';

	for (let i = 0; i < text.length; i++) {
		if (i === pos) cursorState = state;
		const ch = text[i];
		const next = text[i + 1];

		if (state === 'code') {
			if (ch === ';') {
				if (i < pos) {
					stmtStart = i + 1;
				} else {
					stmtEnd = i;
					break;
				}
			} else if (ch === "'") {
				state = 'single';
			} else if (ch === '"') {
				state = 'double';
			} else if (ch === '-' && next === '-') {
				state = 'lineComment';
				i++;
			} else if (ch === '/' && next === '*') {
				state = 'blockComment';
				i++;
			}
		} else if (state === 'single') {
			if (ch === "'" && next === "'") {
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
		} else if (state === 'lineComment') {
			if (ch === '\n') state = 'code';
		} else if (state === 'blockComment') {
			if (ch === '*' && next === '/') {
				state = 'code';
				i++;
			}
		}
	}
	if (pos === text.length) cursorState = state;

	return {
		text: text.slice(stmtStart, stmtEnd),
		start: stmtStart,
		relCursor: pos - stmtStart,
		suppressed: cursorState === 'single' || cursorState === 'lineComment' || cursorState === 'blockComment'
	};
}

/**
 * Extracts referenced table/alias bindings from FROM / JOIN / UPDATE / INTO clauses.
 */
export function extractTableRefs(stmtText) {
	const cleaned = stmtText
		.replace(/--[^\n]*/g, ' ')
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/'(?:''|[^'])*'/g, "''");

	const refs = [];
	const ident = '(?:`[^`]+`|"[^"]+"|[A-Za-z0-9_$]+)';
	const pattern = new RegExp(
		`\\b(?:FROM|JOIN|UPDATE|INTO)\\s+(${ident})(?:\\s*\\.\\s*(${ident}))?(?:\\s+(?:AS\\s+)?(${ident}))?`,
		'gi'
	);
	let m;
	while ((m = pattern.exec(cleaned)) !== null) {
		const part1 = unquoteIdent(m[1]);
		const part2 = m[2] ? unquoteIdent(m[2]) : null;
		const maybeAlias = m[3] ? unquoteIdent(m[3]) : null;
		const schema = part2 ? part1 : null;
		const table = part2 || part1;
		if (!table || RESERVED_AFTER_TABLE.has(table.toUpperCase())) continue;
		const alias = maybeAlias && !RESERVED_AFTER_TABLE.has(maybeAlias.toUpperCase()) ? maybeAlias : null;
		refs.push({ schema, table, alias });
	}
	return refs;
}

/**
 * Determines the SQL clause active right before `relCursor` and extracts qualifier/prefix.
 */
export function analyzeSqlContext(sql, cursor) {
	const stmt = extractCurrentStatement(sql, cursor);
	const before = stmt.text.slice(0, stmt.relCursor);

	// Match optional `qualifier.` + current identifier prefix at cursor
	const tokenMatch = /(?:([`"]?[A-Za-z0-9_$]+[`"]?)\s*\.\s*)?([A-Za-z0-9_$]*)$/.exec(before);
	const qualifier = tokenMatch?.[1] ? unquoteIdent(tokenMatch[1]) : null;
	const prefix = tokenMatch?.[2] || '';
	const replaceStart = stmt.start + stmt.relCursor - prefix.length;

	// Determine most recent SQL clause keyword before current token
	const beforeWithoutToken = before.slice(0, before.length - (tokenMatch?.[0]?.length || 0))
		.replace(/--[^\n]*/g, ' ')
		.replace(/\/\*[\s\S]*?\*\//g, ' ')
		.replace(/'(?:''|[^'])*'/g, "''");

	const clauseRegex = /\b(SELECT|FROM|(?:LEFT|RIGHT|INNER|OUTER|FULL|CROSS)?\s*JOIN|WHERE|ON|GROUP\s+BY|ORDER\s+BY|HAVING|SET|UPDATE|INSERT\s+INTO|DELETE\s+FROM)\b/gi;
	let clause = 'other';
	let cm;
	while ((cm = clauseRegex.exec(beforeWithoutToken)) !== null) {
		const kw = cm[1].replace(/\s+/g, ' ').toUpperCase();
		if (kw === 'FROM' || kw === 'DELETE FROM') clause = 'from';
		else if (kw.endsWith('JOIN')) clause = 'join';
		else if (kw === 'INSERT INTO') clause = 'into';
		else if (kw === 'UPDATE') clause = 'update';
		else if (kw === 'SELECT') clause = 'select';
		else if (kw === 'WHERE') clause = 'where';
		else if (kw === 'ON') clause = 'on';
		else if (kw === 'SET') clause = 'set';
		else if (kw === 'GROUP BY') clause = 'group';
		else if (kw === 'ORDER BY') clause = 'order';
		else if (kw === 'HAVING') clause = 'having';
	}

	return {
		suppressed: stmt.suppressed,
		prefix,
		qualifier,
		replaceStart,
		cursor: stmt.start + stmt.relCursor,
		clause,
		tables: extractTableRefs(stmt.text)
	};
}

function getSchemaRelations(schemaObj) {
	return [...(schemaObj?.tables || []), ...(schemaObj?.views || [])];
}

function resolveMatchingTables(catalog, ref) {
	if (!catalog?.schemas?.length) return [];
	const targetTable = ref.table.toLowerCase();
	const targetSchema = ref.schema ? ref.schema.toLowerCase() : null;
	const matches = [];
	for (const s of catalog.schemas) {
		if (targetSchema && s.name.toLowerCase() !== targetSchema) continue;
		for (const t of getSchemaRelations(s)) {
			if (t.name.toLowerCase() === targetTable) {
				matches.push({ schema: s.name, table: t.name, kind: t.kind || 'table', alias: ref.alias });
			}
		}
	}
	return matches;
}

/**
 * Returns referenced `{ schema, table }` pairs whose columns are not yet cached.
 */
export function findTablesNeedingColumns(context, catalog, columnsByKey, profileId) {
	if (!profileId || !catalog?.schemas?.length) return [];
	const needed = [];
	const seen = new Set();

	const addMatch = m => {
		const key = `${profileId}::${m.schema}.${m.table}`;
		if (seen.has(key) || columnsByKey?.has(key)) return;
		seen.add(key);
		needed.push({ schema: m.schema, table: m.table, key });
	};

	for (const ref of context.tables) {
		for (const m of resolveMatchingTables(catalog, ref)) {
			addMatch(m);
		}
	}
	if (context.qualifier) {
		const qLower = context.qualifier.toLowerCase();
		for (const s of catalog.schemas) {
			for (const t of getSchemaRelations(s)) {
				if (t.name.toLowerCase() === qLower) {
					addMatch({ schema: s.name, table: t.name });
				}
			}
		}
	}
	return needed.slice(0, 6);
}

function matchScore(label, prefixLower) {
	if (!prefixLower) return 1;
	const lower = label.toLowerCase();
	if (lower === prefixLower) return 0;
	if (lower.startsWith(prefixLower)) return 1;
	if (lower.includes(prefixLower)) return 2;
	return -1;
}

/**
 * Builds ranked SQL completion items at `cursor`.
 */
export function getSqlSuggestions({ sql, cursor, dialect = 'postgres', catalog = null, columnsByKey = null, profileId = null, maxItems = 60 }) {
	const ctx = analyzeSqlContext(sql, cursor);
	if (ctx.suppressed) {
		return { context: ctx, items: [] };
	}

	const prefixLower = ctx.prefix.toLowerCase();
	const items = [];
	const seen = new Set();

	const pushItem = (item) => {
		const score = matchScore(item.label, prefixLower);
		if (score < 0) return;
		const dedupeKey = `${item.kind}:${item.label.toLowerCase()}:${item.detail || ''}`;
		if (seen.has(dedupeKey)) return;
		seen.add(dedupeKey);
		items.push({ ...item, _score: score });
	};

	const addColumnsForMatches = (matches, priority = 0) => {
		if (!profileId || !columnsByKey) return 0;
		let added = 0;
		for (const m of matches) {
			const cols = columnsByKey.get(`${profileId}::${m.schema}.${m.table}`) || [];
			for (const col of cols) {
				const pkTag = col.isPrimaryKey ? ' · PK' : '';
				const typeStr = col.typeName ? `${col.typeName}${pkTag}` : (col.isPrimaryKey ? 'PK' : '');
				pushItem({
					label: col.name,
					insertText: col.name,
					kind: 'column',
					kindLabel: '열',
					detail: `${m.alias || m.table}${typeStr ? ` · ${typeStr}` : ''}`,
					priority
				});
				added++;
			}
		}
		return added;
	};

	// 1. Qualified completion (`alias.` or `schema.` or `table.`)
	if (ctx.qualifier) {
		const qLower = ctx.qualifier.toLowerCase();
		if (catalog?.schemas?.length) {
			// 1a. Check referenced table alias or table name
			const refMatches = [];
			for (const ref of ctx.tables) {
				if ((ref.alias && ref.alias.toLowerCase() === qLower) || ref.table.toLowerCase() === qLower) {
					refMatches.push(...resolveMatchingTables(catalog, ref));
				}
			}
			addColumnsForMatches(refMatches, 0);

			// 1b. Check direct table name in catalog
			if (!refMatches.length) {
				const directMatches = [];
				for (const s of catalog.schemas) {
					for (const t of getSchemaRelations(s)) {
						if (t.name.toLowerCase() === qLower) {
							directMatches.push({ schema: s.name, table: t.name, alias: null });
						}
					}
				}
				addColumnsForMatches(directMatches, 0);
			}

			// 1c. Check schema name -> tables, views, sequences, routines in that schema
			for (const s of catalog.schemas) {
				if (s.name.toLowerCase() === qLower) {
					for (const t of getSchemaRelations(s)) {
						pushItem({
							label: t.name,
							insertText: t.name,
							kind: t.kind === 'view' || t.kind === 'materialized-view' ? 'view' : 'table',
							kindLabel: t.kind === 'view' || t.kind === 'materialized-view' ? '뷰' : '테이블',
							detail: s.name,
							priority: 1
						});
					}
					for (const seq of s.sequences || []) {
						pushItem({ label: seq.name, insertText: seq.name, kind: 'sequence', kindLabel: '시퀀스', detail: s.name, priority: 2 });
					}
					for (const rt of s.routines || []) {
						pushItem({ label: rt.name, insertText: `${rt.name}()`, cursorOffsetFromEnd: 1, kind: 'function', kindLabel: rt.kind === 'procedure' ? '프로시저' : '함수', detail: `${s.name}${rt.detail ? ` ${rt.detail}` : ''}`, priority: 2 });
					}
				}
			}
		}
	} else {
		// 2. Unqualified completion based on SQL clause
		const wantsTables = ctx.clause === 'from' || ctx.clause === 'join' || ctx.clause === 'into' || ctx.clause === 'update';

		// 2a. Columns of referenced tables (top priority outside FROM/JOIN)
		if (!wantsTables && catalog?.schemas?.length && ctx.tables.length) {
			const matchedTables = [];
			for (const ref of ctx.tables) {
				if (ref.alias) {
					pushItem({
						label: ref.alias,
						insertText: ref.alias,
						kind: 'alias',
						kindLabel: '별칭',
						detail: ref.table,
						priority: 1
					});
				}
				matchedTables.push(...resolveMatchingTables(catalog, ref));
			}
			addColumnsForMatches(matchedTables, 0);
		}

		// 2b. Schemas, tables, views, sequences & routines from catalog
		if (catalog?.schemas?.length) {
			const tablePriority = wantsTables ? 0 : 2;
			const schemaPriority = wantsTables ? 1 : 3;
			for (const s of catalog.schemas) {
				const rels = getSchemaRelations(s);
				pushItem({
					label: s.name,
					insertText: s.name,
					kind: 'schema',
					kindLabel: '스키마',
					detail: `${rels.length}개 객체`,
					priority: schemaPriority
				});
				for (const t of rels) {
					pushItem({
						label: t.name,
						insertText: t.name,
						kind: t.kind === 'view' || t.kind === 'materialized-view' ? 'view' : 'table',
						kindLabel: t.kind === 'view' || t.kind === 'materialized-view' ? '뷰' : '테이블',
						detail: s.name,
						priority: tablePriority
					});
				}
				if (!wantsTables) {
					for (const seq of s.sequences || []) {
						pushItem({ label: seq.name, insertText: seq.name, kind: 'sequence', kindLabel: '시퀀스', detail: s.name, priority: 2 });
					}
					for (const rt of s.routines || []) {
						pushItem({ label: rt.name, insertText: `${rt.name}()`, cursorOffsetFromEnd: 1, kind: 'function', kindLabel: rt.kind === 'procedure' ? '프로시저' : '함수', detail: `${s.name}${rt.detail ? ` ${rt.detail}` : ''}`, priority: 3 });
					}
				}
			}
		}

		// 2c. SQL functions (outside FROM/JOIN)
		if (!wantsTables) {
			for (const fn of functionsForDialect(dialect)) {
				pushItem({
					label: fn,
					insertText: `${fn}()`,
					cursorOffsetFromEnd: 1,
					kind: 'function',
					kindLabel: '함수',
					detail: dialect.toUpperCase(),
					priority: 3
				});
			}
		}

		// 2d. SQL keywords
		for (const kw of keywordsForDialect(dialect)) {
			pushItem({
				label: kw,
				insertText: kw,
				kind: 'keyword',
				kindLabel: '키워드',
				detail: 'SQL',
				priority: 4
			});
		}
	}

	items.sort((a, b) => {
		if (a._score !== b._score) return a._score - b._score;
		if (a.priority !== b.priority) return a.priority - b.priority;
		return a.label.localeCompare(b.label, 'en', { sensitivity: 'base' });
	});

	return {
		context: ctx,
		items: items.slice(0, maxItems).map(({ _score, ...rest }) => rest)
	};
}
