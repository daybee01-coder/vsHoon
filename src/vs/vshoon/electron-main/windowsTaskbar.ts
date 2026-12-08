/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable, IDisposable, toDisposable } from '../../base/common/lifecycle.js';
import { isWindows } from '../../base/common/platform.js';
import { IEnvironmentMainService } from '../../platform/environment/electron-main/environmentMainService.js';
import { IProductService } from '../../platform/product/common/productService.js';
import { IWorkspacesHistoryMainService } from '../../platform/workspaces/electron-main/workspacesHistoryMainService.js';
import { buildVShoonJumpListTasks } from '../common/windowsTaskbar.js';

/**
 * Customizes the Windows taskbar right-click menu (jump list) for VShoon:
 * replaces upstream's `New Window` (`-n`) task with:
 * 1. `New Window` ("새 창") -> opens the VShoon project selector (`--start-window`).
 * 2. `New Empty Window` ("새 빈 창") -> opens a fresh empty Workbench window directly
 *    (`--new-window --disable-start-window`).
 */
export function registerVShoonWindowsTaskbar(
	productService: IProductService,
	environmentMainService: IEnvironmentMainService,
	workspacesHistoryMainService: IWorkspacesHistoryMainService
): IDisposable {
	if (!isWindows || productService.applicationName !== 'vshoon') {
		return Disposable.None;
	}

	workspacesHistoryMainService.setWindowsJumpListTasksProvider?.(() =>
		buildVShoonJumpListTasks(process.execPath, environmentMainService.appRoot, environmentMainService.isBuilt)
	);

	return toDisposable(() => {
		workspacesHistoryMainService.setWindowsJumpListTasksProvider?.(undefined);
	});
}
