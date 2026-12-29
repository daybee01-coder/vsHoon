/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { URI } from '../../../base/common/uri.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { MockContextKeyService } from '../../../platform/keybinding/test/common/mockKeybindingService.js';
import { bindVShoonEditorTabFilter, classifyVShoonEditorTab, isHtoolsEditor, IVShoonEditorTab, VShoonEditorTabFilter, VSHOON_EDITOR_TAB_FILTER_CONTEXT } from '../../common/editorTabFilter.js';

suite('VShoon Editor Tab Filter', () => {
	const store = ensureNoDisposablesAreLeakedInTestSuite();

	const terminal: IVShoonEditorTab = { typeId: 'workbench.editors.terminal', resource: URI.parse('vscode-terminal:/1/1') };
	const javaFile: IVShoonEditorTab = { typeId: 'workbench.editors.files.fileEditorInput', resource: URI.file('/project/App.java') };
	const sqlFile: IVShoonEditorTab = { typeId: 'workbench.editors.files.fileEditorInput', resource: URI.file('/project/Query.SQL') };
	const untitledSql = { typeId: 'workbench.editors.untitledEditorInput', resource: URI.parse('untitled:Untitled-1'), getLanguageId: () => 'sql' };
	const untitledText = { typeId: 'workbench.editors.untitledEditorInput', resource: URI.parse('untitled:Untitled-2'), getLanguageId: () => 'plaintext' };
	const vsmmNote: IVShoonEditorTab = { typeId: 'workbench.editors.webviewEditor', editorId: 'vshoon.vsmm.blockNote', viewType: 'vshoon.vsmm.blockNote', resource: URI.file('/notes/Memo.vsmm') };
	const vsmmConverter: IVShoonEditorTab = { typeId: 'workbench.editors.webviewInput', editorId: 'mainThreadWebview-vshoon.vsmm.converter', viewType: 'mainThreadWebview-vshoon.vsmm.converter', resource: undefined };
	const vsmmSource: IVShoonEditorTab = { typeId: 'workbench.editors.files.fileEditorInput', resource: URI.file('/notes/Legacy.vsmm.md') };
	const vsmmTextNote: IVShoonEditorTab = { typeId: 'workbench.editors.files.fileEditorInput', resource: URI.file('/notes/Plain.txt') };
	const projectTextFile: IVShoonEditorTab = { typeId: 'workbench.editors.files.fileEditorInput', resource: URI.file('/project/Notes.txt') };
	const htoolsWebview: IVShoonEditorTab = { typeId: 'workbench.editors.webviewInput', editorId: 'mainThreadWebview-vshoon.htools.app', viewType: 'mainThreadWebview-vshoon.htools.app', resource: undefined };
	const htoolsBrowser: IVShoonEditorTab = { typeId: 'workbench.editorinputs.browser', resource: URI.parse('vscode-browser:/vshoon.htools.browser-1') };
	const otherBrowser: IVShoonEditorTab = { typeId: 'workbench.editorinputs.browser', resource: URI.parse('vscode-browser:/browser-2') };

	test('classifies terminal, SQL, VSMM, Htools and main editors', () => {
		assert.deepStrictEqual(
			[terminal, javaFile, sqlFile, untitledSql, untitledText, vsmmNote, vsmmConverter, vsmmSource, vsmmTextNote, projectTextFile, htoolsWebview, htoolsBrowser, otherBrowser].map(editor => classifyVShoonEditorTab(editor, '/notes')),
			['ssh', 'main', 'sql', 'sql', 'main', 'vsmm', 'vsmm', 'vsmm', 'vsmm', 'main', 'htools', 'htools', 'main']
		);
	});

	test('limits Htools layout to its webview and integrated browser editor', () => {
		assert.deepStrictEqual(
			[htoolsWebview, htoolsBrowser, otherBrowser, javaFile, undefined].map(isHtoolsEditor),
			[true, true, false, false, false]
		);
	});

	test('shows only the chosen group and reveals the group of an editor opened elsewhere', () => {
		const filter = store.add(new VShoonEditorTabFilter());
		const contextKeyService = new MockContextKeyService();
		let changes = 0;
		store.add(bindVShoonEditorTabFilter(contextKeyService, () => changes++, filter));

		const visible = () => [terminal, javaFile, untitledSql].map(editor => filter.isVisible(editor));
		const snapshot = [visible()];

		filter.setFilter('sql');
		filter.setFilter('sql');
		snapshot.push(visible());

		filter.reveal(untitledSql);
		filter.reveal(terminal);
		snapshot.push(visible());

		assert.deepStrictEqual({ snapshot, changes, context: contextKeyService.getContextKeyValue(VSHOON_EDITOR_TAB_FILTER_CONTEXT.key) }, {
			snapshot: [[true, true, true], [false, false, true], [true, false, false]],
			changes: 2,
			context: 'ssh'
		});
	});

	test('follows the side bar view container that owns an editor tab group', () => {
		const filter = store.add(new VShoonEditorTabFilter());
		const filters: string[] = [];
		for (const viewContainerId of ['workbench.view.extension.vssh', 'workbench.view.search', 'workbench.view.extension.dbconn', 'workbench.view.extension.vshoon-vsmm', 'workbench.view.explorer']) {
			filter.showForViewContainer(viewContainerId);
			filters.push(filter.filter);
		}

		assert.deepStrictEqual(filters, ['ssh', 'ssh', 'sql', 'vsmm', 'main']);
	});

	test('hides the top editor tab bar while VSMM or Htools is active and restores it on other views or editors', () => {
		const filter = store.add(new VShoonEditorTabFilter());
		filter.setVsmmNotesRoot('/notes');

		const states: Array<{ filter: string; hidesTabBar: boolean }> = [];
		const record = () => states.push({ filter: filter.filter, hidesTabBar: filter.hidesTabBar });

		record();
		filter.showForViewContainer('workbench.view.explorer');
		record();
		filter.showForViewContainer('workbench.view.extension.vshoon-vsmm');
		record();
		filter.reveal(vsmmNote);
		record();
		filter.showForViewContainer('workbench.view.scm');
		record();
		filter.showForViewContainer('workbench.view.extension.vshoon-htools');
		record();
		filter.reveal(htoolsWebview);
		record();
		filter.showForViewContainer('workbench.view.scm');
		record();
		filter.showForViewContainer('workbench.view.extension.vshoon-vsmm');
		record();
		filter.reveal(javaFile);
		record();

		assert.deepStrictEqual(states, [
			{ filter: 'all', hidesTabBar: false },
			{ filter: 'main', hidesTabBar: false },
			{ filter: 'vsmm', hidesTabBar: true },
			{ filter: 'vsmm', hidesTabBar: true },
			{ filter: 'main', hidesTabBar: false },
			{ filter: 'htools', hidesTabBar: true },
			{ filter: 'htools', hidesTabBar: true },
			{ filter: 'main', hidesTabBar: false },
			{ filter: 'vsmm', hidesTabBar: true },
			{ filter: 'main', hidesTabBar: false }
		]);
	});
});
