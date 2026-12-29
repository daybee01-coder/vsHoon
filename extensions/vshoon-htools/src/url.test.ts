/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHtoolsEmbedUrl, DEFAULT_HTOOLS_URL, extractHtoolsOrigin, findHtoolsServer, normalizeHtoolsServerUrl, shouldOpenHtoolsInIntegratedBrowser } from './url';

test('normalizeHtoolsServerUrl validates http/https URLs and strips trailing slashes', () => {
	assert.equal(normalizeHtoolsServerUrl('http://127.0.0.1:3080/'), 'http://127.0.0.1:3080');
	assert.equal(normalizeHtoolsServerUrl('https://tools.example.com/htools///'), 'https://tools.example.com/htools');
	assert.equal(normalizeHtoolsServerUrl('ftp://example.com'), undefined);
	assert.equal(normalizeHtoolsServerUrl('javascript:alert(1)'), undefined);
	assert.equal(normalizeHtoolsServerUrl('   '), undefined);
});

test('buildHtoolsEmbedUrl appends embed and optional theme parameters', () => {
	assert.equal(buildHtoolsEmbedUrl(DEFAULT_HTOOLS_URL, 'dark'), 'http://127.0.0.1:3080/?embed=vshoon&theme=dark');
	assert.equal(buildHtoolsEmbedUrl('https://tools.example.com/app/', 'light'), 'https://tools.example.com/app/?embed=vshoon&theme=light');
	assert.equal(buildHtoolsEmbedUrl('http://localhost:3080', undefined), 'http://localhost:3080/?embed=vshoon');
	assert.equal(extractHtoolsOrigin('https://tools.example.com:8443/sub'), 'https://tools.example.com:8443');
});

test('only the default local setup falls back to a verified Docker server', async () => {
	const dockerUrl = 'http://127.0.0.1:3030';
	const checked: { url: string; verifyHtools: boolean }[] = [];
	const probe = async (url: string, verifyHtools: boolean) => {
		checked.push({ url, verifyHtools });
		return url === dockerUrl && verifyHtools;
	};
	assert.equal(await findHtoolsServer(DEFAULT_HTOOLS_URL, true, probe), dockerUrl);
	assert.deepEqual(checked, [
		{ url: DEFAULT_HTOOLS_URL, verifyHtools: false },
		{ url: dockerUrl, verifyHtools: true }
	]);
	checked.length = 0;
	assert.equal(await findHtoolsServer(DEFAULT_HTOOLS_URL, false, probe), undefined);
	assert.deepEqual(checked, [{ url: DEFAULT_HTOOLS_URL, verifyHtools: false }]);
});

test('opens configured HTTPS servers without probing an authenticated health endpoint', async () => {
	const url = 'https://tools.example.com/htools';
	const result = await findHtoolsServer(url, false, async () => assert.fail('HTTPS must open directly'));
	assert.equal(result, url);
});

test('opens production and Cloudflare Access pages as top-level browser tabs', async ({ mock }) => {
	const url = 'https://tools.example.com/htools';
	assert.equal(await shouldOpenHtoolsInIntegratedBrowser(url, async (input, init) => {
		assert.equal(input, `${url}/?embed=vshoon`);
		assert.equal(init?.redirect, 'manual');
		return Response.redirect('https://example.cloudflareaccess.com/cdn-cgi/access/login/tools.example.com');
	}), true);
	assert.equal(await shouldOpenHtoolsInIntegratedBrowser(url, async () => Response.redirect(`${url}/`)), false);
	assert.equal(await shouldOpenHtoolsInIntegratedBrowser(url, async () => new Response('Htools')), false);
	const request = mock.fn(async () => new Response('Htools'));
	assert.equal(await shouldOpenHtoolsInIntegratedBrowser('https://htools.shoonyee.com', request), true);
	assert.equal(await shouldOpenHtoolsInIntegratedBrowser(DEFAULT_HTOOLS_URL, request), false);
	assert.equal(request.mock.callCount(), 0);
});
