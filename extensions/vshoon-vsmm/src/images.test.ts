/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { imageSize } from './imageSize';
import { imageReferences, readImage, saveImage } from './images';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

test('images round-trip and deduplicate across BlockNote and Markdown references', async t => {
	const root = await mkdtemp(join(tmpdir(), 'vsmm-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	const url = await saveImage(root, png);
	assert.equal(await saveImage(root, png), url);
	assert.equal(await readImage(root, url), png);
	assert.deepEqual([...imageReferences(JSON.stringify({ url }) + '![](' + url + ')')], [url]);
	await assert.rejects(saveImage(root, png, url + 'x'));
	await writeFile(join(root, url), 'corrupt');
	await assert.rejects(readImage(root, url));
});

test('image storage rejects traversal, unsupported content and linked directories', async t => {
	const root = await mkdtemp(join(tmpdir(), 'vsmm-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	await assert.rejects(readImage(root, '../secret'));
	await assert.rejects(saveImage(root, 'PHN2Zz4='));
	await symlink(root, join(root, '.vsmm-assets'), 'junction');
	await assert.rejects(saveImage(root, png));
});

test('image size applies per decoded file and includes exactly 50 MiB', async t => {
	const root = await mkdtemp(join(tmpdir(), 'vsmm-'));
	t.after(() => rm(root, { recursive: true, force: true }));
	const limit = 50 * 1024 * 1024;
	const bytes = Buffer.alloc(limit + 1);
	Buffer.from(png, 'base64').copy(bytes);
	const url = await saveImage(root, bytes.toString('base64', 0, limit));
	assert.equal(Buffer.byteLength(await readImage(root, url), 'base64'), limit);
	await assert.rejects(saveImage(root, bytes.toString('base64')), /Invalid image/);
});

test('display size uses the original ratio for both inputs and rejects invalid sizes', () => {
	const landscape = imageSize('width', 320, 1920, 1080);
	assert.equal(landscape.height, 180);
	assert.deepEqual(imageSize('height', 180, 1920, 1080), landscape);
	assert.equal(imageSize('height', 101, 600, 900).width, 67);
	assert.equal(imageSize('width', 20000, 20000, 10000).valid, true);
	for (const width of [0, -2, 0.5, NaN, Infinity, 16385]) {
		assert.equal(imageSize('width', width, 640, 480).valid, false);
	}
});
