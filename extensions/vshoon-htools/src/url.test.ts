/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildHtoolsEmbedUrl, DEFAULT_HTOOLS_URL, extractHtoolsOrigin, normalizeHtoolsServerUrl } from './url';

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
