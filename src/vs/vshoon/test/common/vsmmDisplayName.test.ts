/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { getVsmmDisplayFileName, stripVsmmNoteFilePrefix } from '../../common/vsmmDisplayName.js';

suite('VShoon VSMM Display Name', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('strips unique on-disk prefixes from VSMM note filenames while leaving other filenames untouched', () => {
		const inputs = [
			'vsmm_a1b2c3d4__회의록.vsmm',
			'vsmm_A1B2C3D4__회의록.vsmm.md',
			'vsmm_01234567__메모.txt',
			'vsmm_deadbeef__note.md',
			'회의록.vsmm',
			'20261207__회의록.vsmm',
			'vsmm_a1b2c3d4__script.ts',
			'vsmm_a1b2c3d4__.vsmm'
		];

		assert.deepStrictEqual(inputs.map(stripVsmmNoteFilePrefix), [
			'회의록.vsmm',
			'회의록.vsmm.md',
			'메모.txt',
			'note.md',
			'회의록.vsmm',
			'20261207__회의록.vsmm',
			'vsmm_a1b2c3d4__script.ts',
			'vsmm_a1b2c3d4__.vsmm'
		]);
	});

	test('resolves clean display names only for prefixed local file VSMM note URIs', () => {
		const uris = [
			URI.file('/notes/vsmm_a1b2c3d4__회의록.vsmm'),
			URI.file('/notes/vsmm_01234567__메모.txt'),
			URI.file('/notes/vsmm_deadbeef__legacy.vsmm.md'),
			URI.file('/notes/회의록.vsmm'),
			URI.file('/project/vsmm_a1b2c3d4__index.ts'),
			URI.parse('untitled:vsmm_a1b2c3d4__회의록.txt')
		];

		assert.deepStrictEqual(uris.map(getVsmmDisplayFileName), [
			'회의록.vsmm',
			'메모.txt',
			'legacy.vsmm.md',
			undefined,
			undefined,
			undefined
		]);
	});
});
