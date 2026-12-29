/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { isNative } from '../../base/common/platform.js';
import { generateUuid } from '../../base/common/uuid.js';
import { CommandsRegistry } from '../../platform/commands/common/commands.js';
import { IBrowserViewWorkbenchService } from '../../workbench/contrib/browserView/common/browserView.js';
import { IEditorGroupsService } from '../../workbench/services/editor/common/editorGroupsService.js';
import { IEditorService } from '../../workbench/services/editor/common/editorService.js';
import { HTOOLS_BROWSER_ID_PREFIX, isHtoolsBrowserResource } from '../common/editorTabFilter.js';

CommandsRegistry.registerCommand('_vshoon.htools.openIntegratedBrowser', async (accessor, url: unknown, reload: unknown): Promise<boolean> => {
	if (!isNative || typeof url !== 'string') {
		return false;
	}
	const destination = URL.parse(url);
	if (destination?.protocol !== 'https:' || destination.username || destination.password) {
		return false;
	}

	const browserService = accessor.get(IBrowserViewWorkbenchService);
	const editorService = accessor.get(IEditorService);
	const group = accessor.get(IEditorGroupsService).mainPart.activeGroup;
	const existing = [...browserService.getKnownBrowserViews().values()].find(input => isHtoolsBrowserResource(input.resource));
	const input = existing ?? browserService.getOrCreateLazy({ id: `${HTOOLS_BROWSER_ID_PREFIX}${generateUuid()}`, url: destination.href });
	const editor = await editorService.openEditor(input, { pinned: true }, group);
	if (editor && existing && reload === true) {
		existing.navigate(destination.href);
	}
	return !!editor;
});
