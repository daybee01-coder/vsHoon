/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { DisposableStore } from '../../base/common/lifecycle.js';
import { INativeHostOptions } from '../../platform/native/common/native.js';
import { INativeHostMainService } from '../../platform/native/electron-main/nativeHostMainService.js';
import { IOpenEmptyWindowOptions, IOpenWindowOptions, IWindowOpenable } from '../../platform/window/common/window.js';
import { IWindowsMainService } from '../../platform/windows/electron-main/windows.js';
import { ILogService } from '../../platform/log/common/log.js';
import { evaluateVShoonNewWindow } from '../common/startWindowPolicy.js';
import { VShoonImeMode } from '../common/terminalImeMemory.js';
import { IVShoonStartWindowMainService } from './startWindowMainService.js';
import { VShoonWindowsImeController } from './windowsIme.js';

/**
 * Intercepts VShoon-specific native-host requests:
 * 1. The Workbench New Window action (marked with `vshoonStartWindow`) opens the compact project chooser.
 * 2. Windows IME mode get/set requests for VSsh SSH terminals delegate to `VShoonWindowsImeController`.
 * Every other native-host method and open request remains owned by upstream.
 */
export function wrapVShoonNativeHostMainService(
	nativeHostMainService: INativeHostMainService,
	startWindowMainService: IVShoonStartWindowMainService,
	windowsMainService: IWindowsMainService,
	disposables: DisposableStore,
	isStartWindowEnabled: () => boolean,
	logService: ILogService
): INativeHostMainService {
	const imeController = disposables.add(new VShoonWindowsImeController());
	const resolveWindowHandle = (windowId: number | undefined, options?: INativeHostOptions): Buffer | undefined => {
		const targetId = options?.targetWindowId ?? windowId;
		const codeWindow = targetId !== undefined
			? windowsMainService.getWindowById(targetId)
			: windowsMainService.getLastActiveWindow();
		const win = codeWindow?.win;
		return win && !win.isDestroyed() ? win.getNativeWindowHandle() : undefined;
	};

	const openEmptyWindow = nativeHostMainService.openWindow.bind(nativeHostMainService) as (windowId: number | undefined, options?: IOpenEmptyWindowOptions) => Promise<void>;
	const openWindow = async (
		windowId: number | undefined,
		arg1?: IOpenEmptyWindowOptions | IWindowOpenable[],
		arg2?: IOpenWindowOptions
	): Promise<void> => {
		const decision = evaluateVShoonNewWindow(!Array.isArray(arg1) && arg1?.vshoonStartWindow === true, isStartWindowEnabled());
		logService.trace('vshoon#newWindowDecision', decision);
		if (decision.show) {
			if (await startWindowMainService.show({ quitWhenClosed: false, sourceWindowId: windowId })) {
				return;
			}
		}

		if (Array.isArray(arg1)) {
			return nativeHostMainService.openWindow(windowId, arg1, arg2);
		}

		return openEmptyWindow(windowId, arg1);
	};

	const getWindowsImeMode = (windowId: number | undefined, options?: INativeHostOptions): Promise<VShoonImeMode | undefined> => {
		return imeController.getMode(resolveWindowHandle(windowId, options));
	};

	const setWindowsImeMode = (windowId: number | undefined, mode: VShoonImeMode, options?: INativeHostOptions): Promise<void> => {
		if (mode !== 'korean' && mode !== 'english') {
			return Promise.resolve();
		}
		return imeController.setMode(resolveWindowHandle(windowId, options), mode);
	};

	return new Proxy(nativeHostMainService, {
		get: (target, property, receiver) => {
			if (property === 'openWindow') {
				return openWindow;
			}
			if (property === 'getWindowsImeMode') {
				return getWindowsImeMode;
			}
			if (property === 'setWindowsImeMode') {
				return setWindowsImeMode;
			}

			const value = Reflect.get(target, property, receiver);

			return typeof value === 'function' ? value.bind(target) : value;
		}
	});
}
