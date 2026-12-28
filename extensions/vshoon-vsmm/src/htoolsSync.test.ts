/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { emptyMeta } from './hierarchy';
import { contentRevisionHash, normalizedContentRevisionHash, normalizeHtoolsSyncUrl, shouldPromptExternalReload, VsmmHtoolsSyncClient } from './htoolsSync';

test('normalizeHtoolsSyncUrl validates and normalizes Htools server URLs', () => {
	assert.equal(normalizeHtoolsSyncUrl('http://127.0.0.1:3080/'), 'http://127.0.0.1:3080');
	assert.equal(normalizeHtoolsSyncUrl('https://notes.example.com/htools///'), 'https://notes.example.com/htools');
	assert.equal(normalizeHtoolsSyncUrl('not-a-url'), 'http://127.0.0.1:3080');
});

test('shouldPromptExternalReload ignores CRLF/BOM differences, unchanged baseline, and dismissed revisions', () => {
	assert.equal(shouldPromptExternalReload('same', 'same').changed, false);
	assert.equal(shouldPromptExternalReload('line1\nline2', '\ufeffline1\r\nline2').changed, false);

	// Local unsaved edit when saved storage did NOT change since baseline -> must NOT prompt.
	const baselineRev = normalizedContentRevisionHash('original saved');
	assert.equal(shouldPromptExternalReload('local unsaved edit', 'original saved', { baselineRev }).changed, false);

	// Saved storage changed externally -> must prompt.
	const first = shouldPromptExternalReload('local draft', 'updated externally', { baselineRev });
	assert.equal(first.changed, true);

	// User chose to keep local content for this revision -> do not prompt again for the same revision.
	assert.equal(shouldPromptExternalReload('local draft', 'updated externally', { baselineRev, ignoredRev: first.latestRev }).changed, false);

	// Another newer external edit arrives -> prompt again.
	const second = shouldPromptExternalReload('local draft', 'updated externally again', { baselineRev, ignoredRev: first.latestRev });
	assert.equal(second.changed, true);
	assert.notEqual(second.latestRev, first.latestRev);
});

test('VsmmHtoolsSyncClient pushes, renames, pulls, and deletes notes with X-Htools-Token header', async () => {
	const received: Array<{ method: string; url: string; token: string | undefined; body: unknown }> = [];
	const notes = new Map<string, string>();
	const assets = new Map<string, string>();
	const server = createServer(async (req, res) => {
		const chunks: Buffer[] = [];
		for await (const chunk of req) {
			chunks.push(Buffer.from(chunk));
		}
		const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : undefined;
		received.push({
			method: req.method ?? '',
			url: req.url ?? '',
			token: typeof req.headers['x-htools-token'] === 'string' ? req.headers['x-htools-token'] : undefined,
			body
		});

		const url = new URL(req.url ?? '/', 'http://127.0.0.1');
		res.setHeader('Content-Type', 'application/json');
		if (url.pathname === '/api/vsmm/image' && req.method === 'PUT') {
			const path = '.vsmm-assets/test.png';
			assets.set(path, body.data);
			res.end(JSON.stringify({ url: path }));
			return;
		}
		if (url.pathname === '/api/vsmm/image' && req.method === 'GET') {
			res.end(JSON.stringify({ data: assets.get(url.searchParams.get('url') ?? '') }));
			return;
		}
		if (req.method === 'PUT' && url.pathname === '/api/vsmm/note') {
			notes.set(body.id, body.content);
			res.end(JSON.stringify({ id: body.id, rev: contentRevisionHash(body.content), mtimeMs: 1234 }));
			return;
		}
		if (req.method === 'GET' && url.pathname === '/api/vsmm/note') {
			const id = url.searchParams.get('id') ?? '';
			const content = notes.get(id) ?? '';
			res.end(JSON.stringify({ id, uid: 'u1', name: 'memo', format: 'text', content, mtimeMs: 1234, rev: contentRevisionHash(content) }));
			return;
		}
		if (req.method === 'POST' && url.pathname === '/api/vsmm/notes/rename') {
			notes.delete(body.id);
			notes.set(body.explicitNewId, body.content ?? '');
			res.end(JSON.stringify({ id: body.explicitNewId, rev: contentRevisionHash(body.content ?? ''), mtimeMs: 1235 }));
			return;
		}
		if (req.method === 'POST' && url.pathname === '/api/vsmm/notes/delete') {
			for (const id of body.ids) {
				notes.delete(id);
			}
			res.end(JSON.stringify({ deleted: body.ids, meta: emptyMeta() }));
			return;
		}
		if (req.method === 'GET' && url.pathname === '/api/vsmm/sync/manifest') {
			const files = [...notes.entries()].map(([id, content]) => ({
				id,
				uid: 'u1',
				name: id,
				format: 'text',
				mtimeMs: 1234,
				size: content.length,
				rev: contentRevisionHash(content)
			}));
			res.end(JSON.stringify({ meta: emptyMeta(), files, serverTime: 9999 }));
			return;
		}
		res.statusCode = 404;
		res.end(JSON.stringify({ error: 'Not found' }));
	});

	await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
	const addr = server.address();
	assert.ok(addr && typeof addr === 'object');

	try {
		const client = new VsmmHtoolsSyncClient(() => ({
			enabled: true,
			serverUrl: `http://127.0.0.1:${addr.port}`,
			apiToken: 'secret-sync-token'
		}));

		const image = await client.pushImage('AQID');
		assert.deepEqual(await client.pullImage(image.url), { data: 'AQID' });

		const pushed = await client.pushNote('memo.txt', 'hello server');
		assert.equal(pushed.id, 'memo.txt');
		assert.equal(pushed.rev, contentRevisionHash('hello server'));

		const pulled = await client.pullNote('memo.txt');
		assert.equal(pulled.content, 'hello server');

		await client.renameNote('memo.txt', 'renamed.txt', 'hello renamed', emptyMeta());
		const manifest = await client.pullManifest();
		assert.deepEqual(manifest.files.map(f => f.id), ['renamed.txt']);

		await client.deleteNotes(['renamed.txt']);
		assert.equal(notes.size, 0);
		assert.ok(received.every(item => item.token === 'secret-sync-token'));
	} finally {
		await new Promise<void>(resolve => server.close(() => resolve()));
	}
});
