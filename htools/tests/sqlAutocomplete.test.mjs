import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	analyzeSqlContext,
	findTablesNeedingColumns,
	getSqlSuggestions
} from '../public/sqlAutocomplete.js';

const sampleCatalog = {
	schemas: [
		{
			name: 'public',
			tables: [
				{ name: 'users', kind: 'table' },
				{ name: 'orders', kind: 'table' }
			],
			views: [
				{ name: 'active_users_v', kind: 'view' }
			],
			sequences: [
				{ name: 'users_id_seq', kind: 'sequence' }
			],
			routines: [
				{ name: 'calc_total', kind: 'function', detail: '(bigint)' }
			]
		},
		{
			name: 'audit',
			tables: [
				{ name: 'login_logs', kind: 'table' }
			]
		}
	]
};

const sampleColumns = new Map([
	['p1::public.users', [
		{ name: 'user_id', typeName: 'bigint', isPrimaryKey: true },
		{ name: 'user_name', typeName: 'varchar(100)', isPrimaryKey: false },
		{ name: 'email', typeName: 'varchar(255)', isPrimaryKey: false }
	]],
	['p1::public.orders', [
		{ name: 'order_id', typeName: 'bigint', isPrimaryKey: true },
		{ name: 'user_id', typeName: 'bigint', isPrimaryKey: false },
		{ name: 'total_amount', typeName: 'numeric', isPrimaryKey: false }
	]]
]);

test('SQL autocomplete prioritizes tables & schemas after FROM and JOIN', () => {
	const sql = 'SELECT * FROM us';
	const { context, items } = getSqlSuggestions({
		sql,
		cursor: sql.length,
		dialect: 'postgres',
		catalog: sampleCatalog,
		columnsByKey: sampleColumns,
		profileId: 'p1'
	});
	assert.equal(context.clause, 'from');
	assert.equal(context.prefix, 'us');
	assert.equal(context.replaceStart, sql.length - 2);
	assert.equal(items[0].label, 'users');
	assert.equal(items[0].kind, 'table');
});

test('SQL autocomplete resolves alias-qualified columns and schema-qualified tables', () => {
	const sql = 'SELECT u.us FROM public.users u JOIN orders o ON o.user_id = u.user_id';
	const cursor = 'SELECT u.us'.length;
	const { context, items } = getSqlSuggestions({
		sql,
		cursor,
		dialect: 'postgres',
		catalog: sampleCatalog,
		columnsByKey: sampleColumns,
		profileId: 'p1'
	});
	assert.equal(context.qualifier, 'u');
	assert.equal(context.prefix, 'us');
	assert.deepEqual(items.map(i => i.label), ['user_id', 'user_name']);
	assert.ok(items.every(i => i.kind === 'column'));

	const schemaSql = 'SELECT * FROM audit.';
	const schemaRes = getSqlSuggestions({
		sql: schemaSql,
		cursor: schemaSql.length,
		dialect: 'postgres',
		catalog: sampleCatalog,
		columnsByKey: sampleColumns,
		profileId: 'p1'
	});
	assert.equal(schemaRes.context.qualifier, 'audit');
	assert.deepEqual(schemaRes.items.map(i => i.label), ['login_logs']);
});

test('SQL autocomplete suggests dialect-specific keywords/functions and suppresses inside strings/comments', () => {
	const oracleSql = 'SELECT NV';
	const oracleRes = getSqlSuggestions({
		sql: oracleSql,
		cursor: oracleSql.length,
		dialect: 'oracle'
	});
	assert.ok(oracleRes.items.some(i => i.label === 'NVL'));

	const inString = "SELECT 'us";
	const strRes = getSqlSuggestions({
		sql: inString,
		cursor: inString.length,
		dialect: 'postgres',
		catalog: sampleCatalog
	});
	assert.equal(strRes.context.suppressed, true);
	assert.equal(strRes.items.length, 0);
});

test('findTablesNeedingColumns identifies uncached referenced tables for lazy loading', () => {
	const sql = 'SELECT * FROM login_logs l WHERE ';
	const ctx = analyzeSqlContext(sql, sql.length);
	const missing = findTablesNeedingColumns(ctx, sampleCatalog, sampleColumns, 'p1');
	assert.deepEqual(missing.map(m => `${m.schema}.${m.table}`), ['audit.login_logs']);
});
