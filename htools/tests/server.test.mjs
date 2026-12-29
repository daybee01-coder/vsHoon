import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../server/config.mjs';
import { buildDropObjectSql, isDestructiveOrWriteSql, splitSqlStatements } from '../server/dbconnService.mjs';
import { buildApproximateTableDdl } from '../server/dbExecutor.mjs';
import { createHtoolsServer } from '../server/index.mjs';

test('default configuration uses port 3080 and configurable blobDir', () => {
	const cfg = loadConfig();
	assert.equal(cfg.port, 3080);
	assert.ok(cfg.blobDir.endsWith('blob'));
});

test('SQL write guard and multi-statement splitter handle comments, strings, and dollar quotes', () => {
	assert.equal(isDestructiveOrWriteSql('SELECT * FROM users'), false);
	assert.equal(isDestructiveOrWriteSql('-- comment\n/* block */ SELECT 1'), false);
	assert.equal(isDestructiveOrWriteSql('-- comment\nDELETE FROM users'), true);
	assert.equal(isDestructiveOrWriteSql('UPDATE accounts SET balance = 0'), true);

	const multi = `
		-- first query; not a separator
		SELECT 'a;b' AS txt;
		/* block; comment */
		SELECT 2 AS num;
		SELECT $$hello;world$$;
		-- trailing comment only
	`;
	const stmts = splitSqlStatements(multi);
	assert.equal(stmts.length, 3);
	assert.ok(stmts[0].includes("SELECT 'a;b' AS txt"));
	assert.ok(stmts[1].includes('SELECT 2 AS num'));
	assert.equal(stmts[2], 'SELECT $$hello;world$$');
});

test('buildDropObjectSql and buildApproximateTableDdl handle tables, indexes, sequences, and routines across dialects', () => {
	assert.equal(buildDropObjectSql({ kind: 'table', schema: 'public', name: 'users' }, 'postgres'), 'DROP TABLE "public"."users"');
	assert.equal(buildDropObjectSql({ kind: 'index', schema: 'mydb', table: 'users', name: 'idx_email' }, 'mysql'), 'DROP INDEX `idx_email` ON `mydb`.`users`');
	assert.equal(buildDropObjectSql({ kind: 'index', schema: 'public', name: 'idx_email' }, 'postgres'), 'DROP INDEX "public"."idx_email"');
	assert.equal(buildDropObjectSql({ kind: 'sequence', schema: 'HR', name: 'EMP_SEQ' }, 'oracle'), 'DROP SEQUENCE "HR"."EMP_SEQ"');
	assert.equal(buildDropObjectSql({ kind: 'sequence', schema: 'mydb', name: 's1' }, 'mysql'), null);
	assert.equal(
		buildDropObjectSql({ kind: 'function', schema: 'public', name: 'calc', dropArguments: 'pg_catalog.int4' }, 'postgres'),
		'DROP FUNCTION "public"."calc"(pg_catalog.int4)'
	);

	const ddl = buildApproximateTableDdl(
		{ schema: 'public', name: 'orders', kind: 'table' },
		[
			{ name: 'id', typeName: 'bigint', nullable: false, isPrimaryKey: true },
			{ name: 'user_id', typeName: 'bigint', nullable: false, isPrimaryKey: false }
		],
		[{ name: 'idx_orders_user', unique: false, columns: ['user_id'] }],
		[{ name: 'fk_orders_user', columns: ['user_id'], referencedSchema: 'public', referencedTable: 'users', referencedColumns: ['id'], onDelete: 'CASCADE' }],
		'postgres'
	);
	assert.ok(ddl.includes('CREATE TABLE "public"."orders"'));
	assert.ok(ddl.includes('PRIMARY KEY ("id")'));
	assert.ok(ddl.includes('FOREIGN KEY ("user_id") REFERENCES "public"."users" ("id") ON DELETE CASCADE'));
	assert.ok(ddl.includes('CREATE INDEX "idx_orders_user" ON "public"."orders" ("user_id");'));
});

test('Htools HTTP server end-to-end: auth, encrypted VSsh/DBConn CRUD, VSMM sync, and PWA assets', async () => {
	const tmp = mkdtempSync(join(tmpdir(), 'htools-e2e-'));
	const instance = createHtoolsServer({
		config: {
			configPath: join(tmp, 'htools.config.json'),
			port: 0,
			host: '127.0.0.1',
			blobDir: join(tmp, 'blob'),
			vsmmDir: join(tmp, 'blob', 'vsmm'),
			vaultDir: join(tmp, 'blob', '_vault'),
			sessionTtlHours: 24,
			dbDefaultMaxRows: 500,
			allowFrameAncestors: '*',
			allowLocalVsmmSyncWithoutToken: false
		}
	});

	const addr = await instance.start();
	const base = `http://127.0.0.1:${addr.port}`;
	try {
		// 1. PWA manifest, SW, and local xterm assets are served
		const manifestRes = await fetch(`${base}/manifest.webmanifest`);
		assert.equal(manifestRes.status, 200);
		const manifest = await manifestRes.json();
		assert.equal(manifest.short_name, 'Htools');
		assert.equal(manifest.display, 'standalone');

		const swRes = await fetch(`${base}/sw.js`);
		assert.equal(swRes.status, 200);

		const wsModRes = await fetch(`${base}/vsshWorkspace.js`);
		assert.equal(wsModRes.status, 200);

		const ghosttyRes = await fetch(`${base}/vendor/ghostty/ghostty-web.js?v=0.4.0`);
		assert.equal(ghosttyRes.status, 200);
		assert.match(ghosttyRes.headers.get('content-type'), /javascript/);

		const xtermRes = await fetch(`${base}/vendor/xterm/xterm.js`);
		assert.equal(xtermRes.status, 200);

		const bnJsRes = await fetch(`${base}/vendor/blocknote/vsmm-blocknote.js`);
		assert.equal(bnJsRes.status, 200);
		const bnCssRes = await fetch(`${base}/vendor/blocknote/vsmm-blocknote.css`);
		assert.equal(bnCssRes.status, 200);

		for (const iconPath of ['/favicon.ico', '/icons/vshoon-logo.svg', '/icons/vshoon-logo.png', '/icons/icon-32.png', '/icons/icon-180.png', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/vsmm.svg', '/icons/vssh.svg', '/icons/dbconn.svg']) {
			assert.equal((await fetch(`${base}${iconPath}`)).status, 200, `expected ${iconPath} to be served`);
		}
		assert.ok(manifest.icons.some(i => i.sizes === '192x192'));
		assert.ok(manifest.icons.some(i => i.sizes === '512x512'));
		assert.ok(Array.isArray(manifest.display_override) && manifest.display_override.includes('window-controls-overlay'));

		// 2. Unauthenticated requests to VSsh / DBConn / VSMM / Agent download are rejected
		assert.equal((await fetch(`${base}/api/vssh/tree`)).status, 401);
		assert.equal((await fetch(`${base}/api/dbconn/profiles`)).status, 401);
		assert.equal((await fetch(`${base}/api/vsmm/tree`)).status, 401);
		assert.equal((await fetch(`${base}/api/agent/download`)).status, 401);

		// 3. Initial setup & unlock
		const setupRes = await fetch(`${base}/api/auth/setup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ masterPassword: 'test-master-pass' })
		});
		assert.equal(setupRes.status, 200);
		const setupData = await setupRes.json();
		assert.equal(setupData.unlocked, true);
		assert.ok(setupData.sessionToken);
		assert.ok(setupData.syncToken);

		const authHeaders = {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${setupData.sessionToken}`
		};

		// 4. VSsh session encrypted storage + decrypted listing (password masked) + useLocalBridge connect-info
		const addSsh = await fetch(`${base}/api/vssh/sessions`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({
				sessionName: '개발서버',
				hostName: '10.1.2.3',
				portNumber: 22,
				userName: 'dev',
				authMethod: 'password',
				password: 'ssh-secret-value',
				useLocalBridge: true
			})
		});
		assert.equal(addSsh.status, 201);
		const sshTree = await (await fetch(`${base}/api/vssh/tree`, { headers: authHeaders })).json();
		assert.equal(sshTree.sessions.length, 1);
		assert.equal(sshTree.sessions[0].sessionName, '개발서버');
		assert.equal(sshTree.sessions[0].useLocalBridge, true);
		assert.equal(sshTree.sessions[0].hasPassword, true);
		assert.equal(sshTree.sessions[0].password, undefined);

		const sshConnInfo = await (await fetch(`${base}/api/vssh/sessions/${encodeURIComponent(sshTree.sessions[0].id)}/connect-info`, {
			method: 'POST',
			headers: authHeaders
		})).json();
		assert.equal(sshConnInfo.session.password, 'ssh-secret-value');
		assert.equal(sshConnInfo.session.useLocalBridge, true);

		// 4b. VSsh folder creation & drag-and-drop move (session -> folder -> root, folder -> folder + cycle guard)
		const folderA = await (await fetch(`${base}/api/vssh/folders`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ name: '운영', parentId: null })
		})).json();
		const folderB = await (await fetch(`${base}/api/vssh/folders`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ name: '하위', parentId: folderA.id })
		})).json();
		const movedSess = await (await fetch(`${base}/api/vssh/sessions/${encodeURIComponent(sshTree.sessions[0].id)}/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ parentId: folderA.id })
		})).json();
		assert.equal(movedSess.parentId, folderA.id);
		const movedSessRoot = await (await fetch(`${base}/api/vssh/sessions/${encodeURIComponent(sshTree.sessions[0].id)}/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ parentId: null })
		})).json();
		assert.equal(movedSessRoot.parentId, null);
		const cycleMove = await fetch(`${base}/api/vssh/folders/${encodeURIComponent(folderA.id)}/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ parentId: folderB.id })
		});
		assert.equal(cycleMove.status, 400);

		// 4c. WSL session stored in VSsh tree & movable into folders
		const addWsl = await fetch(`${base}/api/vssh/sessions`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({
				sessionType: 'wsl',
				sessionName: 'WSL: Ubuntu',
				wslTarget: 'Ubuntu',
				parentId: folderA.id
			})
		});
		assert.equal(addWsl.status, 201);
		const createdWsl = await addWsl.json();
		assert.equal(createdWsl.sessionType, 'wsl');
		assert.equal(createdWsl.wslTarget, 'Ubuntu');
		assert.equal(createdWsl.parentId, folderA.id);
		const movedWsl = await (await fetch(`${base}/api/vssh/sessions/${encodeURIComponent(createdWsl.id)}/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ parentId: null })
		})).json();
		assert.equal(movedWsl.parentId, null);

		const encSshRaw = readFileSync(join(tmp, 'blob', '_vault', 'vssh-sessions.enc'), 'utf8');
		assert.equal(encSshRaw.includes('ssh-secret-value'), false);

		// 5. DBConn profile encrypted storage + readOnly query block
		const addDb = await fetch(`${base}/api/dbconn/profiles`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({
				name: '운영DB',
				dialect: 'postgres',
				host: 'db.internal',
				port: 5432,
				database: 'prod',
				user: 'reader',
				password: 'db-secret-value',
				readOnly: true,
				useLocalBridge: true,
				environment: 'production'
			})
		});
		assert.equal(addDb.status, 201);
		const dbCreated = await addDb.json();
		const dbList = await (await fetch(`${base}/api/dbconn/profiles`, { headers: authHeaders })).json();
		assert.equal(dbList.profiles.length, 1);
		assert.equal(dbList.profiles[0].useLocalBridge, true);
		assert.equal(dbList.profiles[0].hasPassword, true);
		assert.equal(dbList.profiles[0].password, undefined);

		const dbConnInfo = await (await fetch(`${base}/api/dbconn/profiles/${encodeURIComponent(dbCreated.id)}/connect-info`, {
			method: 'POST',
			headers: authHeaders
		})).json();
		assert.equal(dbConnInfo.profile.password, 'db-secret-value');
		assert.equal(dbConnInfo.profile.useLocalBridge, true);

		// 5a. DBConn profile & folder drag-and-drop move + dialect icon asset check
		const dbMovedFolder = await (await fetch(`${base}/api/dbconn/profiles/${encodeURIComponent(dbCreated.id)}/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ folder: '운영' })
		})).json();
		assert.equal(dbMovedFolder.folder, '운영');
		const dbFolderNested = await (await fetch(`${base}/api/dbconn/folders/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ sourceFolder: '운영', targetParentFolder: '그룹' })
		})).json();
		assert.equal(dbFolderNested.folder, '그룹/운영');
		const dbMovedRoot = await (await fetch(`${base}/api/dbconn/profiles/${encodeURIComponent(dbCreated.id)}/move`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ folder: '' })
		})).json();
		assert.equal(dbMovedRoot.folder, '');
		assert.equal((await fetch(`${base}/icons/dialects/postgres-on-production.svg`)).status, 200);
		assert.equal((await fetch(`${base}/sqlAutocomplete.js`)).status, 200);

		const encDbRaw = readFileSync(join(tmp, 'blob', '_vault', 'dbconn-profiles.enc'), 'utf8');
		assert.equal(encDbRaw.includes('db-secret-value'), false);

		const blockedQuery = await fetch(`${base}/api/dbconn/query`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ profileId: dbCreated.id, sql: 'SELECT 1; DELETE FROM users;' })
		});
		assert.equal(blockedQuery.status, 400);

		const blockedDrop = await fetch(`${base}/api/dbconn/objects/drop`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ profileId: dbCreated.id, objects: [{ kind: 'table', schema: 'public', name: 'users' }] })
		});
		assert.equal(blockedDrop.status, 400);

		// 5b. Blob-backed SQL query pages CRUD + Settings cleanup API + Live SSH terminal registry
		const createdSqlA = await (await fetch(`${base}/api/dbconn/sql-files`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ title: '조회1', sql: 'SELECT 1;', profileId: dbCreated.id })
		})).json();
		assert.ok(createdSqlA.id);
		const createdSqlEmpty = await (await fetch(`${base}/api/dbconn/sql-files`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ title: '빈탭', sql: '' })
		})).json();
		assert.ok(createdSqlEmpty.id);

		const sqlUpdated = await (await fetch(`${base}/api/dbconn/sql-files/${encodeURIComponent(createdSqlA.id)}`, {
			method: 'PUT',
			headers: authHeaders,
			body: JSON.stringify({ sql: 'SELECT 42 AS answer;', title: '수정된조회' })
		})).json();
		assert.equal(sqlUpdated.title, '수정된조회');

		const sqlListBefore = await (await fetch(`${base}/api/dbconn/sql-files?includeContent=1`, { headers: authHeaders })).json();
		assert.equal(sqlListBefore.totalCount, 2);
		assert.equal(sqlListBefore.emptyCount, 1);
		assert.equal(sqlListBefore.files.find(f => f.id === createdSqlA.id).sql, 'SELECT 42 AS answer;');

		const cleaned = await (await fetch(`${base}/api/dbconn/sql-files/cleanup`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ mode: 'empty' })
		})).json();
		assert.equal(cleaned.deletedCount, 1);
		assert.equal(cleaned.remainingCount, 1);

		const liveTerms = await (await fetch(`${base}/api/vssh/terminals`, { headers: authHeaders })).json();
		assert.ok(Array.isArray(liveTerms.terminals));

		// 6. VSMM sync via X-Htools-Token (used by vs Hoon VSMM extension)
		const syncHeaders = {
			'Content-Type': 'application/json',
			'X-Htools-Token': setupData.syncToken
		};
		const imageApi = base + '/api/vsmm/image';
		const upload = data => fetch(imageApi, { method: 'PUT', headers: syncHeaders, body: JSON.stringify({ data }) });
		const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
		const { url } = await (await upload(data)).json();
		assert.match(url, /^\.vsmm-assets\/[a-f0-9]{64}\.png$/);
		assert.deepEqual(await (await upload(data)).json(), { url });
		const download = path => fetch(imageApi + '?url=' + encodeURIComponent(path), { headers: syncHeaders });
		assert.deepEqual(await (await download(url)).json(), { data });
		assert.equal((await download('../.vsmm-meta.json')).status, 400);
		assert.equal((await upload('PHN2Zz4=')).status, 400);

		const pushRes = await fetch(`${base}/api/vsmm/note`, {
			method: 'PUT',
			headers: syncHeaders,
			body: JSON.stringify({
				id: 'vsmm_11223344__서버연동메모.txt',
				content: 'vs Hoon에서 저장한 내용'
			})
		});
		assert.equal(pushRes.status, 200);

		const manifestData = await (await fetch(`${base}/api/vsmm/sync/manifest`, { headers: syncHeaders })).json();
		assert.equal(manifestData.files.length, 1);
		assert.equal(manifestData.files[0].id, 'vsmm_11223344__서버연동메모.txt');

		const pullRes = await (await fetch(`${base}/api/vsmm/note?id=${encodeURIComponent('vsmm_11223344__서버연동메모.txt')}`, { headers: syncHeaders })).json();
		assert.equal(pullRes.content, 'vs Hoon에서 저장한 내용');

		// 6b. VSMM duplicate & template converter API (matching vs Hoon VSMM Converter)
		const dupRes = await fetch(`${base}/api/vsmm/notes/duplicate`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ ids: ['vsmm_11223344__서버연동메모.txt'] })
		});
		assert.equal(dupRes.status, 200);
		const dupData = await dupRes.json();
		assert.equal(dupData.createdIds.length, 1);

		const mdToHtml = await (await fetch(`${base}/api/vsmm/convert`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ source: 'md', target: 'html', input: '# 제목\n\n본문 **강조**' })
		})).json();
		assert.ok(mdToHtml.output.includes('<h1>제목</h1>'));
		assert.ok(mdToHtml.output.includes('<strong>강조</strong>'));
		assert.ok(mdToHtml.previewHtml.includes('<h1>제목</h1>'));

		const htmlToMd = await (await fetch(`${base}/api/vsmm/convert`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ source: 'html', target: 'md', input: '<h2>소제목</h2><p>내용</p>' })
		})).json();
		assert.ok(htmlToMd.output.includes('## 소제목'));

		const textToUni = await (await fetch(`${base}/api/vsmm/convert`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ source: 'text', target: 'unicode', input: 'Hi 한', preserveAscii: true })
		})).json();
		assert.equal(textToUni.output, 'Hi \\uD55C');

		const jsonPretty = await (await fetch(`${base}/api/vsmm/convert`, {
			method: 'POST',
			headers: authHeaders,
			body: JSON.stringify({ source: 'text', target: 'json', input: '{"a":1,"b":[2,3]}' })
		})).json();
		assert.ok(jsonPretty.output.includes('\n  "a": 1'));

		const agentDl = await fetch(`${base}/api/agent/download`, { headers: authHeaders });
		assert.equal(agentDl.status, 200);
		assert.match(agentDl.headers.get('content-disposition') || '', /htools-agent\.(?:cjs|mjs)/);
		assert.ok((await agentDl.text()).includes('createLocalWslBridge'));

		// 7. Lock revokes session
		await fetch(`${base}/api/auth/lock`, { method: 'POST', headers: authHeaders });
		assert.equal((await fetch(`${base}/api/vssh/tree`, { headers: authHeaders })).status, 401);
	} finally {
		await instance.close();
		rmSync(tmp, { recursive: true, force: true });
	}
});

test('Cloudflare Access session bypasses master password after initial unlock and across restarts', async () => {
	const tmp = mkdtempSync(join(tmpdir(), 'htools-cf-bypass-'));
	const makeJwt = payload => {
		const h = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
		const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
		return `${h}.${p}.sig`;
	};
	const sharedConfig = {
		configPath: join(tmp, 'htools.config.json'),
		port: 0,
		host: '127.0.0.1',
		blobDir: join(tmp, 'blob'),
		vsmmDir: join(tmp, 'blob', 'vsmm'),
		vaultDir: join(tmp, 'blob', '_vault'),
		sessionTtlHours: 24,
		dbDefaultMaxRows: 500,
		allowFrameAncestors: '*',
		allowLocalVsmmSyncWithoutToken: false,
		cfAccessBypass: true,
		cfAccessAllowedEmails: ['owner@example.com']
	};

	let server1 = createHtoolsServer({ config: sharedConfig });
	let server2 = null;
	try {
		const addr1 = await server1.start();
		const base1 = `http://127.0.0.1:${addr1.port}`;

		// Setup once with master password so server persists cf-unlock.key
		const setupRes = await fetch(`${base1}/api/auth/setup`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ masterPassword: 'cf-test-master-password' })
		});
		assert.equal(setupRes.status, 200);
		await server1.close();
		server1 = null;

		// Restart server (simulates container restart)
		server2 = createHtoolsServer({ config: sharedConfig });
		const addr2 = await server2.start();
		const base2 = `http://127.0.0.1:${addr2.port}`;

		// Without CF headers -> still locked
		const anonStatus = await (await fetch(`${base2}/api/auth/status`)).json();
		assert.equal(anonStatus.unlocked, false);

		// Expired CF JWT -> rejected
		const expiredJwt = makeJwt({ email: 'owner@example.com', exp: Math.floor(Date.now() / 1000) - 60 });
		const expiredStatus = await (await fetch(`${base2}/api/auth/status`, {
			headers: { 'Cf-Access-Jwt-Assertion': expiredJwt }
		})).json();
		assert.equal(expiredStatus.unlocked, false);

		// Unlisted email -> rejected
		const otherJwt = makeJwt({ email: 'other@example.com', exp: Math.floor(Date.now() / 1000) + 3600 });
		const otherStatus = await (await fetch(`${base2}/api/auth/status`, {
			headers: { 'Cf-Access-Authenticated-User-Email': 'other@example.com', 'Cf-Access-Jwt-Assertion': otherJwt }
		})).json();
		assert.equal(otherStatus.unlocked, false);

		// Valid CF Access session -> auto-unlocks with Set-Cookie and allows encrypted VSsh API
		const validJwt = makeJwt({ email: 'owner@example.com', exp: Math.floor(Date.now() / 1000) + 3600 });
		const cfStatusRes = await fetch(`${base2}/api/auth/status`, {
			headers: {
				'Cf-Access-Authenticated-User-Email': 'owner@example.com',
				'Cf-Access-Jwt-Assertion': validJwt
			}
		});
		assert.equal(cfStatusRes.status, 200);
		assert.match(cfStatusRes.headers.get('set-cookie') || '', /htools_session=/);
		const cfStatus = await cfStatusRes.json();
		assert.equal(cfStatus.unlocked, true);
		assert.equal(cfStatus.cfAccessEmail, 'owner@example.com');

		const vsshRes = await fetch(`${base2}/api/vssh/tree`, {
			headers: { Cookie: `CF_Authorization=${validJwt}` }
		});
		assert.equal(vsshRes.status, 200);
	} finally {
		if (server1) await server1.close();
		if (server2) await server2.close();
		rmSync(tmp, { recursive: true, force: true });
	}
});
