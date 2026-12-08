/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { localize } from '../../nls.js';

export const VSHOON_TASKBAR_NEW_WINDOW_ARG = '--start-window';
export const VSHOON_TASKBAR_NEW_EMPTY_WINDOW_ARGS = '--new-window --disable-start-window';

export interface IVShoonJumpListTask {
	readonly type: 'task';
	readonly title: string;
	readonly description: string;
	readonly program: string;
	readonly args: string;
	readonly iconPath: string;
	readonly iconIndex: number;
}

function quoteCommandArg(value: string): string {
	return `"${value.replace(/"/g, '\\"')}"`;
}

function formatTaskArgs(appRoot: string, isBuilt: boolean, flagArgs: string): string {
	return isBuilt ? flagArgs : `${quoteCommandArg(appRoot)} ${flagArgs}`;
}

/**
 * Builds the VShoon Windows taskbar jump-list Tasks entries.
 * Replaces upstream's default "New Window" (`-n`) entry with explicit entries for opening
 * the VShoon project selector (start window) and opening a fresh empty Workbench window.
 */
export function buildVShoonJumpListTasks(execPath: string, appRoot: string, isBuilt: boolean): IVShoonJumpListTask[] {
	return [
		{
			type: 'task',
			title: localize('vshoon.taskbar.newWindow', "New Window"),
			description: localize('vshoon.taskbar.newWindowDesc', "Opens the project selector"),
			program: execPath,
			args: formatTaskArgs(appRoot, isBuilt, VSHOON_TASKBAR_NEW_WINDOW_ARG),
			iconPath: execPath,
			iconIndex: 0
		},
		{
			type: 'task',
			title: localize('vshoon.taskbar.newEmptyWindow', "New Empty Window"),
			description: localize('vshoon.taskbar.newEmptyWindowDesc', "Opens a new empty window"),
			program: execPath,
			args: formatTaskArgs(appRoot, isBuilt, VSHOON_TASKBAR_NEW_EMPTY_WINDOW_ARGS),
			iconPath: execPath,
			iconIndex: 0
		}
	];
}
