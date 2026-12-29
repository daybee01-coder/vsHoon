import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import WebSocket from 'ws';
import { createLocalWslBridge, decodeWslOutput } from '../agent/wsl-bridge.mjs';

test('decodeWslOutput handles UTF-16LE BOM, raw UTF-16LE, and UTF-8', () => {
	const utf16Bom = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Ubuntu\r\n', 'utf16le')]);
	assert.equal(decodeWslOutput(utf16Bom).trim(), 'Ubuntu');
	const utf16Raw = Buffer.from('Debian\r\n', 'utf16le');
	assert.equal(decodeWslOutput(utf16Raw).trim(), 'Debian');
	assert.equal(decodeWslOutput(Buffer.from('Alpine\n', 'utf8')).trim(), 'Alpine');
});

test('Local WSL bridge enforces token auth, PNA CORS headers, FS ops, and live PTY over WebSocket', async () => {
	const tmp = mkdtempSync(join(tmpdir(), 'htools-wsl-bridge-'));
	const bridge = createLocalWslBridge({ port: 0 });
	const info = await bridge.start();
	const headers = {
		'Content-Type': 'application/json',
		'X-Htools-Agent-Token': info.token
	};

	try {
		// 1. Preflight includes Private Network Access header so remote HTTPS pages are not blocked by Chrome PNA
		const preflight = await fetch(`${info.url}/api/wsl/distros`, {
			method: 'OPTIONS',
			headers: {
				Origin: 'https://remote.example.com',
				'Access-Control-Request-Method': 'GET',
				'Access-Control-Request-Private-Network': 'true'
			}
		});
		assert.equal(preflight.status, 204);
		assert.equal(preflight.headers.get('access-control-allow-private-network'), 'true');
		assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://remote.example.com');

		// 2. Unauthenticated HTTP & WebSocket are rejected with 401
		assert.equal((await fetch(`${info.url}/api/wsl/distros`)).status, 401);
		assert.equal((await fetch(`${info.url}/api/wsl/distros`, { headers: { 'X-Htools-Agent-Token': 'wrong' } })).status, 401);

		// 3. Authenticated target listing works
		const distrosRes = await fetch(`${info.url}/api/wsl/distros`, { headers });
		assert.equal(distrosRes.status, 200);
		const distrosData = await distrosRes.json();
		assert.ok(Array.isArray(distrosData.targets));
		assert.ok(distrosData.targets.length >= 1);

		// 4. Filesystem CRUD (used by bottom SFTP panel & main-panel editor on WSL tabs)
		const subDir = join(tmp, '새 폴더');
		assert.equal((await fetch(`${info.url}/api/fs/mkdir`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', path: subDir })
		})).status, 200);

		const fileA = join(subDir, 'hello.txt');
		assert.equal((await fetch(`${info.url}/api/fs/write-text`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', path: fileA, content: '로컬 WSL 편집 테스트' })
		})).status, 200);

		const readData = await (await fetch(`${info.url}/api/fs/read-text?target=local&path=${encodeURIComponent(fileA)}`, { headers })).json();
		assert.equal(readData.content, '로컬 WSL 편집 테스트');

		const fileB = join(subDir, 'renamed.txt');
		assert.equal((await fetch(`${info.url}/api/fs/rename`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', oldPath: fileA, newPath: fileB })
		})).status, 200);

		const listed = await (await fetch(`${info.url}/api/fs/list?target=local&path=${encodeURIComponent(subDir)}`, { headers })).json();
		assert.equal(listed.entries.length, 1);
		assert.equal(listed.entries[0].name, 'renamed.txt');

		assert.equal((await fetch(`${info.url}/api/fs/delete`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', path: fileB })
		})).status, 200);

		// 5. Live interactive PTY over raw RFC6455 WebSocket + persistent reattach across reload via terminalId
		if (process.platform !== 'win32') {
			const persistentId = 'wsl-persist-test-1';
			const wsUrl = `ws://127.0.0.1:${info.port}/ws/wsl?target=local&terminalId=${encodeURIComponent(persistentId)}&token=${encodeURIComponent(info.token)}`;

			// First connection: export a shell variable and verify output, then disconnect WITHOUT closing PTY
			const firstOut = await new Promise((resolveOut, rejectOut) => {
				const ws = new WebSocket(wsUrl);
				let acc = '';
				const timer = setTimeout(() => { ws.close(); rejectOut(new Error(`PTY timed out; received: ${acc}`)); }, 5000);
				ws.on('open', () => {
					ws.send(JSON.stringify({ type: 'resize', cols: 80, rows: 24 }));
					// Split the UTF-8 bytes of 한 across PTY reads. The command echo contains only ASCII.
					ws.send(JSON.stringify({ type: 'input', data: "printf '\\355\\225'; sleep 0.1; printf '\\234\\n'\n" }));
					ws.send(JSON.stringify({ type: 'input', data: 'export HTOOLS_PERSIST_VAR=SURVIVED_RELOAD; echo FIRST_CONNECT_OK\n' }));
				});
				ws.on('message', raw => {
					const msg = JSON.parse(raw.toString('utf8'));
					if (msg.type === 'output') {
						acc += msg.data;
						if (acc.includes('FIRST_CONNECT_OK') && acc.includes('한')) {
							clearTimeout(timer);
							ws.close();
							resolveOut(acc);
						}
					}
				});
				ws.on('error', err => { clearTimeout(timer); rejectOut(err); });
			});
			assert.ok(firstOut.includes('FIRST_CONNECT_OK'));
			assert.ok(firstOut.includes('한'));

			// Second connection with same terminalId: reattaches to SAME shell (variable still set + scrollback replayed)
			const second = await new Promise((resolveOut, rejectOut) => {
				const ws = new WebSocket(wsUrl);
				let acc = '';
				let reattached = false;
				const timer = setTimeout(() => { ws.close(); rejectOut(new Error(`Reattach timed out; received: ${acc}`)); }, 5000);
				ws.on('open', () => {
					ws.send(JSON.stringify({ type: 'input', data: 'echo VAR=$HTOOLS_PERSIST_VAR\n' }));
				});
				ws.on('message', raw => {
					const msg = JSON.parse(raw.toString('utf8'));
					if (msg.type === 'status' && msg.reattached) reattached = true;
					if (msg.type === 'output') {
						acc += msg.data;
						if (acc.includes('VAR=SURVIVED_RELOAD')) {
							clearTimeout(timer);
							ws.send(JSON.stringify({ type: 'close' }));
							ws.close();
							resolveOut({ acc, reattached });
						}
					}
				});
				ws.on('error', err => { clearTimeout(timer); rejectOut(err); });
			});
			assert.equal(second.reattached, true);
			assert.ok(second.acc.includes('FIRST_CONNECT_OK'), 'expected buffered scrollback replay');
			assert.ok(second.acc.includes('VAR=SURVIVED_RELOAD'), 'expected live shell state preserved');
		}

		// 6. Loopback SSH prepare/close & DB readOnly write guard on local bridge
		const sshPrepRes = await fetch(`${info.url}/api/ssh/prepare`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ session: { id: 's-1', sessionName: '사내서버', hostName: '10.0.0.5', portNumber: 22, userName: 'dev', password: 'pw' } })
		});
		assert.equal(sshPrepRes.status, 200);
		const sshPrep = await sshPrepRes.json();
		assert.ok(sshPrep.ticketId);

		const sshCloseRes = await fetch(`${info.url}/api/ssh/close`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ terminalId: 'non-existent' })
		});
		assert.equal(sshCloseRes.status, 200);

		const dbGuardRes = await fetch(`${info.url}/api/db/query`, {
			method: 'POST',
			headers,
			body: JSON.stringify({
				profile: { dialect: 'postgres', host: '127.0.0.1', port: 5432, user: 'u', password: 'p', readOnly: true },
				sql: 'DELETE FROM accounts'
			})
		});
		assert.equal(dbGuardRes.status, 400);
		const dbGuardErr = await dbGuardRes.json();
		assert.match(dbGuardErr.error, /읽기 전용/);

		// 7. Host PC Local Explorer (/api/local-fs/*) CRUD & bidirectional transfer with WSL/local target
		const localRoot = join(tmp, 'local-pc-root');
		assert.equal((await fetch(`${info.url}/api/local-fs/mkdir`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ path: localRoot })
		})).status, 200);

		const localFile = join(localRoot, 'note.txt');
		assert.equal((await fetch(`${info.url}/api/local-fs/write-text`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ path: localFile, content: '로컬 PC 탐색기 테스트' })
		})).status, 200);

		const localRead = await (await fetch(`${info.url}/api/local-fs/read-text?path=${encodeURIComponent(localFile)}`, { headers })).json();
		assert.equal(localRead.content, '로컬 PC 탐색기 테스트');

		const localRenamed = join(localRoot, 'note-renamed.txt');
		assert.equal((await fetch(`${info.url}/api/local-fs/rename`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ oldPath: localFile, newPath: localRenamed })
		})).status, 200);

		const localListed = await (await fetch(`${info.url}/api/local-fs/list?path=${encodeURIComponent(localRoot)}`, { headers })).json();
		assert.equal(localListed.entries.length, 1);
		assert.equal(localListed.entries[0].name, 'note-renamed.txt');
		assert.ok(Array.isArray(localListed.drives));

		// Transfer local PC -> WSL(local) directory
		const remoteDir = join(tmp, 'remote-target');
		assert.equal((await fetch(`${info.url}/api/fs/mkdir`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', path: remoteDir })
		})).status, 200);

		const upRes = await fetch(`${info.url}/api/local-fs/transfer-to-wsl`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', localPath: localRenamed, remoteDir })
		});
		assert.equal(upRes.status, 200);
		const upRead = await (await fetch(`${info.url}/api/fs/read-text?target=local&path=${encodeURIComponent(join(remoteDir, 'note-renamed.txt'))}`, { headers })).json();
		assert.equal(upRead.content, '로컬 PC 탐색기 테스트');

		// Transfer WSL(local) -> local PC directory
		const localInbox = join(tmp, 'local-inbox');
		assert.equal((await fetch(`${info.url}/api/local-fs/mkdir`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ path: localInbox })
		})).status, 200);

		const downRes = await fetch(`${info.url}/api/local-fs/transfer-from-wsl`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ target: 'local', remotePath: join(remoteDir, 'note-renamed.txt'), localDir: localInbox })
		});
		assert.equal(downRes.status, 200);
		const downRead = await (await fetch(`${info.url}/api/local-fs/read-text?path=${encodeURIComponent(join(localInbox, 'note-renamed.txt'))}`, { headers })).json();
		assert.equal(downRead.content, '로컬 PC 탐색기 테스트');

		// Delete local PC file
		assert.equal((await fetch(`${info.url}/api/local-fs/delete`, {
			method: 'POST',
			headers,
			body: JSON.stringify({ path: localRenamed })
		})).status, 200);
		const localAfterDelete = await (await fetch(`${info.url}/api/local-fs/list?path=${encodeURIComponent(localRoot)}`, { headers })).json();
		assert.equal(localAfterDelete.entries.length, 0);
	} finally {
		await bridge.close();
		rmSync(tmp, { recursive: true, force: true });
	}
});
