/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { addDisposableListener } from '../../base/browser/dom.js';
import { Event } from '../../base/common/event.js';
import { Disposable, DisposableMap, DisposableStore, IDisposable } from '../../base/common/lifecycle.js';
import { isWindows } from '../../base/common/platform.js';
import { IConfigurationService } from '../../platform/configuration/common/configuration.js';
import { isVShoonSshTerminal, IVShoonTerminalImeDescriptor, VShoonImeMode, VShoonTerminalImeMemory } from '../common/terminalImeMemory.js';

export const VSHOON_VSSH_REMEMBER_IME_SETTING = 'vssh.terminal.rememberImeState';

export interface IVShoonImeNativeHostServiceLike {
	getWindowsImeMode(options?: { targetWindowId?: number }): Promise<VShoonImeMode | undefined>;
	setWindowsImeMode(mode: VShoonImeMode, options?: { targetWindowId?: number }): Promise<void>;
}

export interface IVShoonTerminalInstanceLike {
	readonly instanceId: number;
	readonly hasFocus: boolean;
	readonly onDidFocus: Event<unknown>;
	readonly onDidBlur: Event<unknown>;
	readonly onDisposed: Event<unknown>;
	readonly imeDescriptor: IVShoonTerminalImeDescriptor;
	getTextarea(): HTMLTextAreaElement | undefined;
}

export interface IVShoonTerminalHostLike {
	readonly instances: readonly IVShoonTerminalInstanceLike[];
	readonly onDidCreateInstance: Event<IVShoonTerminalInstanceLike>;
	readonly onDidChangeWindowFocus: Event<boolean>;
	readonly windowId: number;
}

const IME_TOGGLE_KEYS = new Set(['HangulMode', 'KanaMode', 'Process', 'Alphanumeric', 'AltRight']);

/**
 * Tracks focus transitions on VSsh SSH terminals and preserves each terminal's Windows
 * Korean/English IME state across focus changes inside the Workbench and across OS windows.
 */
export function registerVShoonTerminalImeMemory(
	terminalHost: IVShoonTerminalHostLike,
	nativeHostService: IVShoonImeNativeHostServiceLike,
	configurationService: IConfigurationService
): IDisposable {
	if (!isWindows) {
		return Disposable.None;
	}

	const store = new DisposableStore();
	const instanceDisposables = store.add(new DisposableMap<number, DisposableStore>());
	const targetWindowId = terminalHost.windowId;
	const memory = new VShoonTerminalImeMemory(
		{
			getMode: () => nativeHostService.getWindowsImeMode({ targetWindowId }),
			setMode: mode => nativeHostService.setWindowsImeMode(mode, { targetWindowId })
		},
		() => configurationService.getValue<boolean>(VSHOON_VSSH_REMEMBER_IME_SETTING) !== false
	);

	let warmedUp = false;

	const attachTextareaListeners = (instance: IVShoonTerminalInstanceLike, terminalId: string, textareaStore: DisposableStore) => {
		const textarea = instance.getTextarea();
		if (!textarea) {
			return;
		}
		let refreshTimer: ReturnType<typeof setTimeout> | undefined;
		const scheduleRefresh = () => {
			if (refreshTimer !== undefined) {
				clearTimeout(refreshTimer);
			}
			refreshTimer = setTimeout(() => {
				refreshTimer = undefined;
				memory.onTerminalInputModeMayHaveChanged(terminalId);
			}, 30);
		};
		textareaStore.add({
			dispose: () => {
				if (refreshTimer !== undefined) {
					clearTimeout(refreshTimer);
					refreshTimer = undefined;
				}
			}
		});
		textareaStore.add(addDisposableListener(textarea, 'keydown', event => {
			if (IME_TOGGLE_KEYS.has(event.key) || IME_TOGGLE_KEYS.has(event.code) || (event.shiftKey && event.code === 'Space')) {
				scheduleRefresh();
			}
		}));
		textareaStore.add(addDisposableListener(textarea, 'compositionstart', () => {
			scheduleRefresh();
		}));
	};

	const trackInstance = (instance: IVShoonTerminalInstanceLike) => {
		if (!isVShoonSshTerminal(instance.imeDescriptor) || instanceDisposables.has(instance.instanceId)) {
			return;
		}
		if (!warmedUp) {
			warmedUp = true;
			memory.warmUp();
		}

		const terminalId = String(instance.instanceId);
		const disposables = new DisposableStore();
		const textareaStore = disposables.add(new DisposableStore());
		let textareaBound = false;

		const ensureTextareaBound = () => {
			if (!textareaBound && instance.getTextarea()) {
				textareaBound = true;
				attachTextareaListeners(instance, terminalId, textareaStore);
			}
		};

		ensureTextareaBound();
		if (instance.hasFocus) {
			memory.onTerminalFocus(terminalId);
		}

		disposables.add(instance.onDidFocus(() => {
			ensureTextareaBound();
			memory.onTerminalFocus(terminalId);
		}));
		disposables.add(instance.onDidBlur(() => {
			memory.onTerminalBlur(terminalId);
		}));
		disposables.add(instance.onDisposed(() => {
			memory.onTerminalDispose(terminalId);
			instanceDisposables.deleteAndDispose(instance.instanceId);
		}));

		instanceDisposables.set(instance.instanceId, disposables);
	};

	for (const instance of terminalHost.instances) {
		trackInstance(instance);
	}
	store.add(terminalHost.onDidCreateInstance(trackInstance));
	store.add(terminalHost.onDidChangeWindowFocus(focused => {
		if (focused) {
			memory.onWindowFocus();
		} else {
			memory.onWindowBlur();
		}
	}));

	return store;
}
