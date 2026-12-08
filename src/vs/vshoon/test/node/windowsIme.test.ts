/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { createRequire } from 'module';
import { FileAccess } from '../../../base/common/network.js';
import { isWindows } from '../../../base/common/platform.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';

interface IWindowsImeNativeAddon {
	getImeMode(nativeWindowHandle: Buffer): string | undefined;
	setImeMode(nativeWindowHandle: Buffer, mode: string): boolean;
}

suite('VShoon Windows IME Native Addon', () => {

	test('loads the compiled N-API addon and rejects invalid window handles safely', () => {
		if (!isWindows) {
			return;
		}
		const addonPath = FileAccess.asFileUri('vs/vshoon/electron-main/vshoon_win_ime.node').fsPath;
		const nodeRequire = createRequire(import.meta.url);
		const addon = nodeRequire(addonPath) as IWindowsImeNativeAddon;

		assert.strictEqual(typeof addon.getImeMode, 'function');
		assert.strictEqual(typeof addon.setImeMode, 'function');

		const zeroHandle = Buffer.alloc(8);
		const shortHandle = Buffer.alloc(2);
		const bogusHandle = Buffer.from([0xff, 0xff, 0xff, 0x7f, 0, 0, 0, 0]);

		assert.strictEqual(addon.getImeMode(zeroHandle), undefined);
		assert.strictEqual(addon.getImeMode(shortHandle), undefined);
		assert.strictEqual(addon.getImeMode(bogusHandle), undefined);

		assert.strictEqual(addon.setImeMode(zeroHandle, 'korean'), false);
		assert.strictEqual(addon.setImeMode(shortHandle, 'english'), false);
		assert.strictEqual(addon.setImeMode(bogusHandle, 'korean'), false);
		assert.strictEqual(addon.setImeMode(zeroHandle, 'invalid'), false);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
