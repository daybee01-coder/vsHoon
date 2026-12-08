/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createRequire } from 'module';
import { Disposable } from '../../base/common/lifecycle.js';
import { FileAccess } from '../../base/common/network.js';
import { isWindows } from '../../base/common/platform.js';
import { VShoonImeMode } from '../common/terminalImeMemory.js';

interface IWindowsImeNativeAddon {
	getImeMode(nativeWindowHandle: Buffer): string | undefined;
	setImeMode(nativeWindowHandle: Buffer, mode: VShoonImeMode): boolean;
}

const ADDON_RELATIVE_PATH = 'vs/vshoon/electron-main/vshoon_win_ime.node';

function isValidImeMode(value: unknown): value is VShoonImeMode {
	return value === 'korean' || value === 'english';
}

function isNonZeroHandleBuffer(buffer: Buffer | undefined): buffer is Buffer {
	if (!buffer) {
		return false;
	}
	if (buffer.length >= 8) {
		return buffer.readBigUInt64LE(0) !== 0n;
	}
	if (buffer.length >= 4) {
		return buffer.readUInt32LE(0) !== 0;
	}
	return false;
}

/**
 * Reads and updates the Windows Korean/English IME conversion state for a given Electron window
 * handle through the in-process `vshoon_win_ime.node` N-API addon (`imm32.dll` / `user32.dll`).
 *
 * No external shell, scripting host, or child process is spawned at runtime.
 */
export class VShoonWindowsImeController extends Disposable {

	private addon: IWindowsImeNativeAddon | null | undefined;
	private disposed = false;

	async getMode(nativeWindowHandle: Buffer | undefined): Promise<VShoonImeMode | undefined> {
		if (!isWindows || this.disposed || !isNonZeroHandleBuffer(nativeWindowHandle)) {
			return undefined;
		}
		const addon = this.loadAddon();
		if (!addon) {
			return undefined;
		}
		try {
			const result = addon.getImeMode(nativeWindowHandle);
			return isValidImeMode(result) ? result : undefined;
		} catch {
			return undefined;
		}
	}

	async setMode(nativeWindowHandle: Buffer | undefined, mode: VShoonImeMode): Promise<void> {
		if (!isWindows || this.disposed || !isNonZeroHandleBuffer(nativeWindowHandle)) {
			return;
		}
		const addon = this.loadAddon();
		if (!addon) {
			return;
		}
		try {
			addon.setImeMode(nativeWindowHandle, mode);
		} catch {
			// Best-effort OS IME sync; never disrupt terminal focus changes.
		}
	}

	override dispose(): void {
		this.disposed = true;
		super.dispose();
	}

	private loadAddon(): IWindowsImeNativeAddon | undefined {
		if (this.addon !== undefined) {
			return this.addon ?? undefined;
		}
		try {
			const addonPath = FileAccess.asFileUri(ADDON_RELATIVE_PATH).fsPath;
			const nodeRequire = createRequire(import.meta.url);
			const loaded = nodeRequire(addonPath) as Partial<IWindowsImeNativeAddon> | undefined;
			if (loaded && typeof loaded.getImeMode === 'function' && typeof loaded.setImeMode === 'function') {
				this.addon = loaded as IWindowsImeNativeAddon;
				return this.addon;
			}
		} catch {
			// Fallback gracefully if native addon is unavailable.
		}
		this.addon = null;
		return undefined;
	}
}
