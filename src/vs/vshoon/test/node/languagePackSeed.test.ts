/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { promises as fs } from 'fs';
import { tmpdir } from 'os';
import { join } from '../../../base/common/path.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { seedVShoonLanguagePacks, toVShoonLanguagePacks } from '../../node/languagePackSeed.js';

suite('VShoon Language Pack Seed', () => {

	const extensionPath = join('C:', 'app', 'extensions', 'vshoon-language-pack-ko');

	const manifest = {
		name: 'vshoon-language-pack-ko',
		publisher: 'vshoon',
		version: '1.131.0',
		contributes: {
			localizations: [{
				languageId: 'ko',
				languageName: 'Korean',
				localizedLanguageName: '한국어',
				translations: [
					{ id: 'vscode', path: './translations/main.i18n.json' },
					{ id: 'vscode.git', path: './translations/extensions/vscode.git.i18n.json' }
				]
			}]
		}
	};

	test('describes a pack the way the shared process would', () => {
		assert.deepStrictEqual(toVShoonLanguagePacks(manifest, extensionPath), {
			ko: {
				hash: 'e85d5a342eafd51e6aacaadec40f4b4f',
				label: '한국어',
				extensions: [{ extensionIdentifier: { id: 'vshoon.vshoon-language-pack-ko' }, version: '1.131.0' }],
				translations: {
					'vscode': join(extensionPath, 'translations', 'main.i18n.json'),
					'vscode.git': join(extensionPath, 'translations', 'extensions', 'vscode.git.i18n.json')
				}
			}
		});
	});

	test('ignores anything that could not be resolved back to a translation file', () => {
		const incomplete = [
			{ ...manifest, version: undefined },
			{ ...manifest, contributes: { localizations: [{ ...manifest.contributes.localizations[0], languageId: undefined }] } },
			{ ...manifest, contributes: { localizations: [{ ...manifest.contributes.localizations[0], translations: [] }] } },
			{ ...manifest, contributes: { localizations: [{ ...manifest.contributes.localizations[0], translations: [{ id: 'vscode', path: undefined }] }] } },
			{ ...manifest, contributes: undefined },
			undefined
		];

		assert.deepStrictEqual(incomplete.map(entry => toVShoonLanguagePacks(entry, extensionPath)), incomplete.map(() => ({})));
	});

	test('refreshes stale VShoon-owned entries while preserving other language packs', async () => {
		const tempRoot = await fs.mkdtemp(join(tmpdir(), 'vshoon-lang-seed-'));
		try {
			const userDataPath = join(tempRoot, 'user-data');
			const extensionsRoot = join(tempRoot, 'extensions');
			const packDir = join(extensionsRoot, 'vshoon-language-pack-ko');
			await fs.mkdir(packDir, { recursive: true });
			await fs.mkdir(userDataPath, { recursive: true });

			const updatedManifest = { ...manifest, version: '1.131.0-vshoon.deadbeef' };
			await fs.writeFile(join(packDir, 'package.json'), JSON.stringify(updatedManifest), 'utf8');

			const staleIndex = {
				ko: toVShoonLanguagePacks(manifest, join('D:', 'old-location', 'vshoon-language-pack-ko')).ko,
				ja: {
					hash: 'custom-ja-hash',
					label: '日本語',
					extensions: [{ extensionIdentifier: { id: 'ms-ceintl.vscode-language-pack-ja' }, version: '1.131.0' }],
					translations: { vscode: join('D:', 'user-ext', 'ja.json') }
				}
			};
			const indexPath = join(userDataPath, 'languagepacks.json');
			await fs.writeFile(indexPath, JSON.stringify(staleIndex), 'utf8');

			const changed = await seedVShoonLanguagePacks(userDataPath, extensionsRoot);
			assert.strictEqual(changed, true);

			const written = JSON.parse(await fs.readFile(indexPath, 'utf8'));
			assert.deepStrictEqual(written, {
				ko: toVShoonLanguagePacks(updatedManifest, packDir).ko,
				ja: staleIndex.ja
			});

			// Running again with no change is a no-op.
			assert.strictEqual(await seedVShoonLanguagePacks(userDataPath, extensionsRoot), false);
		} finally {
			await fs.rm(tempRoot, { recursive: true, force: true });
		}
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
