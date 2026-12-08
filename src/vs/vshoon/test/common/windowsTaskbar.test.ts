/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { buildVShoonJumpListTasks, VSHOON_TASKBAR_NEW_EMPTY_WINDOW_ARGS, VSHOON_TASKBAR_NEW_WINDOW_ARG } from '../../common/windowsTaskbar.js';

suite('VShoon Windows Taskbar', () => {

	test('replaces the default jump-list task with project-selector and empty-window entries', () => {
		const builtTasks = buildVShoonJumpListTasks('D:\\vs Hoon\\vs Hoon.exe', 'D:\\vs Hoon\\resources\\app', true);
		assert.deepStrictEqual(builtTasks, [
			{
				type: 'task',
				title: 'New Window',
				description: 'Opens the project selector',
				program: 'D:\\vs Hoon\\vs Hoon.exe',
				args: VSHOON_TASKBAR_NEW_WINDOW_ARG,
				iconPath: 'D:\\vs Hoon\\vs Hoon.exe',
				iconIndex: 0
			},
			{
				type: 'task',
				title: 'New Empty Window',
				description: 'Opens a new empty window',
				program: 'D:\\vs Hoon\\vs Hoon.exe',
				args: VSHOON_TASKBAR_NEW_EMPTY_WINDOW_ARGS,
				iconPath: 'D:\\vs Hoon\\vs Hoon.exe',
				iconIndex: 0
			}
		]);

		const devTasks = buildVShoonJumpListTasks('C:\\electron.exe', 'D:\\project\\.core', false);
		assert.deepStrictEqual(devTasks.map(task => task.args), [
			`"D:\\project\\.core" ${VSHOON_TASKBAR_NEW_WINDOW_ARG}`,
			`"D:\\project\\.core" ${VSHOON_TASKBAR_NEW_EMPTY_WINDOW_ARGS}`
		]);
	});

	ensureNoDisposablesAreLeakedInTestSuite();
});
