/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { isVShoonSshTerminal, IVShoonImeController, VShoonImeMode, VShoonTerminalImeMemory } from '../../common/terminalImeMemory.js';

suite('VShoon Terminal IME Memory', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('identifies VSsh SSH/WSL editor terminals without matching regular local terminals', () => {
		assert.deepStrictEqual(
			[
				isVShoonSshTerminal({ isEditorLocation: true, isCustomPty: true, isExtensionOwned: true, isTransient: true }),
				isVShoonSshTerminal({ isEditorLocation: true, isCustomPty: false, isExtensionOwned: false, isTransient: true }),
				isVShoonSshTerminal({ isEditorLocation: true, isCustomPty: false, isExtensionOwned: false, isTransient: false }),
				isVShoonSshTerminal({ isEditorLocation: false, isCustomPty: true, isExtensionOwned: true, isTransient: true })
			],
			[true, true, false, false]
		);
	});

	test('remembers English or Korean on blur and restores it after external IME changes', async () => {
		let currentMode: VShoonImeMode = 'english';
		const sets: VShoonImeMode[] = [];
		const controller: IVShoonImeController = {
			async getMode() { return currentMode; },
			async setMode(mode) { currentMode = mode; sets.push(mode); }
		};
		const memory = new VShoonTerminalImeMemory(controller);

		memory.onTerminalFocus('ssh-1');
		await memory.whenIdle();
		assert.strictEqual(memory.getRememberedMode('ssh-1'), 'english');

		// Blur SSH terminal while in English, switch to Korean elsewhere, then return to SSH.
		memory.onTerminalBlur('ssh-1');
		await memory.whenIdle();
		currentMode = 'korean';
		memory.onTerminalFocus('ssh-1');
		await memory.whenIdle();
		assert.strictEqual(currentMode, 'english');

		// Switch to Korean inside SSH terminal, blur, change to English outside, then return.
		currentMode = 'korean';
		memory.onTerminalBlur('ssh-1');
		await memory.whenIdle();
		currentMode = 'english';
		memory.onTerminalFocus('ssh-1');
		await memory.whenIdle();
		assert.strictEqual(currentMode, 'korean');
		assert.deepStrictEqual(sets, ['english', 'korean']);
	});

	test('preserves independent IME modes per SSH terminal and across OS window Alt+Tab', async () => {
		let currentMode: VShoonImeMode = 'english';
		const controller: IVShoonImeController = {
			async getMode() { return currentMode; },
			async setMode(mode) { currentMode = mode; }
		};
		const memory = new VShoonTerminalImeMemory(controller);

		memory.onTerminalFocus('ssh-1');
		await memory.whenIdle();
		currentMode = 'english';

		// Directly switch from ssh-1 (English) to ssh-2 (starts Korean).
		memory.onTerminalBlur('ssh-1');
		memory.onTerminalFocus('ssh-2');
		await memory.whenIdle();
		currentMode = 'korean';
		memory.onTerminalInputModeMayHaveChanged('ssh-2');
		await memory.whenIdle();

		// Alt+Tab away from vs Hoon, change IME to English in another app, Alt+Tab back.
		memory.onWindowBlur();
		await memory.whenIdle();
		currentMode = 'english';
		memory.onWindowFocus();
		await memory.whenIdle();
		assert.strictEqual(currentMode, 'korean');

		// Switch back to ssh-1 -> restores English.
		memory.onTerminalBlur('ssh-2');
		memory.onTerminalFocus('ssh-1');
		await memory.whenIdle();
		assert.strictEqual(currentMode, 'english');

		// Dispose forgets stored state.
		memory.onTerminalDispose('ssh-1');
		assert.strictEqual(memory.getRememberedMode('ssh-1'), undefined);
	});

	test('skips IME changes when disabled by configuration', async () => {
		let currentMode: VShoonImeMode = 'english';
		let calls = 0;
		const controller: IVShoonImeController = {
			async getMode() { calls++; return currentMode; },
			async setMode(mode) { calls++; currentMode = mode; }
		};
		const memory = new VShoonTerminalImeMemory(controller, () => false);

		memory.onTerminalFocus('ssh-1');
		memory.onTerminalBlur('ssh-1');
		currentMode = 'korean';
		memory.onTerminalFocus('ssh-1');
		await memory.whenIdle();

		assert.deepStrictEqual({ currentMode, calls }, { currentMode: 'korean', calls: 0 });
	});
});
