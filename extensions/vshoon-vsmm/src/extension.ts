/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { ConverterView } from './converterView';
import { editorId, openNote, PageEditor } from './editor';
import { errorText, Notes, viewId } from './notes';
import { noteSuffix } from './page';

export function activate(context: vscode.ExtensionContext): void {
	let editor!: PageEditor;
	const notes = new Notes(context, openNote, () => converter.open(), uri => editor.copy(uri, 'markdown'), uri => editor.reload(uri));
	const converter = new ConverterView(context.extensionUri, {
		hasFolder: () => notes.hasFolder(),
		saveMarkdownNote: markdown => notes.createNoteFromMarkdown(markdown),
		saveTextNote: text => notes.createNoteFromText(text)
	});
	editor = new PageEditor(context.extensionUri, {
		pickNoteLink: excludeUri => notes.pickNoteForLink(excludeUri),
		openNoteLink: uid => notes.openByUid(uid),
		renameNote: uri => notes.inline('rename', notes.idForUri(uri)),
		syncHeading: async (uri, text) => {
			await notes.syncFilenameFromHeading(uri, text);
		},
		saveWithoutHeadingSync: document => notes.saveWithoutHeadingSync(document),
		image: (uri, action, value) => notes.image(uri, action, value),
		checkExternalChange: uri => notes.checkExternalChangeForUri(uri)
	});
	context.subscriptions.push(
		notes,
		converter,
		vscode.window.registerWebviewViewProvider(viewId, notes, { webviewOptions: { retainContextWhenHidden: true } }),
		vscode.window.registerCustomEditorProvider(editorId, editor, { webviewOptions: { retainContextWhenHidden: true } })
	);

	function register(name: string, run: (id: string | undefined, uri: vscode.Uri | undefined) => Promise<void> | void): void {
		context.subscriptions.push(vscode.commands.registerCommand('vshoon.vsmm.' + name, async (target?: { entryId?: string } | vscode.Uri) => {
			try {
				const uri = target instanceof vscode.Uri ? target : undefined;
				const id = target instanceof vscode.Uri ? undefined : target?.entryId;
				await run(typeof id === 'string' ? id : undefined, uri);
			} catch (error) {
				void vscode.window.showErrorMessage(vscode.l10n.t("VSMM: {0}", errorText(error)));
			}
		}));
	}

	function activeNoteUri(): vscode.Uri | undefined {
		const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		if (tab instanceof vscode.TabInputCustom && tab.viewType === editorId) {
			return tab.uri;
		}
		if (tab instanceof vscode.TabInputText) {
			return tab.uri;
		}
		return vscode.window.activeTextEditor?.document.uri;
	}

	async function noteUri(id: string | undefined, uri: vscode.Uri | undefined): Promise<vscode.Uri> {
		if (id !== undefined) {
			const selected = await notes.noteUri(id);
			if (selected) {
				return selected;
			}
		}
		const note = uri ?? activeNoteUri();
		if (note?.scheme === 'file' && noteSuffix(note.path)) {
			return note;
		}
		throw new Error(vscode.l10n.t("Open or select a VSMM note."));
	}

	register('chooseFolder', () => notes.chooseFolder());
	register('newNote', () => notes.inline('newNote', undefined, 'markdown'));
	register('newTextNote', () => notes.inline('newNote', undefined, 'text'));
	register('newChildNote', id => notes.inline('newChildNote', id, 'markdown'));
	register('newChildTextNote', id => notes.inline('newChildNote', id, 'text'));
	register('rename', (id, uri) => notes.inline('rename', id ?? notes.idForUri(uri ?? activeNoteUri())));
	register('convertToText', async (id, uri) => {
		const targetId = id ?? notes.idForUri(uri ?? activeNoteUri());
		if (!targetId) {
			throw new Error(vscode.l10n.t("Open or select a VSMM note."));
		}
		await notes.convertFormat(targetId, 'text');
	});
	register('convertToMarkdown', async (id, uri) => {
		const targetId = id ?? notes.idForUri(uri ?? activeNoteUri());
		if (!targetId) {
			throw new Error(vscode.l10n.t("Open or select a VSMM note."));
		}
		await notes.convertFormat(targetId, 'markdown');
	});
	register('refresh', () => notes.refresh());
	register('reloadNote', async (id, uri) => {
		const targetId = id ?? notes.idForUri(uri ?? activeNoteUri());
		if (!targetId) {
			throw new Error(vscode.l10n.t("Open or select a VSMM note."));
		}
		await notes.reloadNote(targetId);
	});
	register('reloadAll', () => notes.reloadAllFromServer());
	register('search', () => notes.search());
	register('trash', async (id, uri) => {
		const targetIds = notes.resolveTargetIds(id ?? notes.idForUri(uri ?? activeNoteUri()));
		if (targetIds.length) {
			await notes.trashMany(targetIds);
		} else {
			throw new Error(vscode.l10n.t("Open or select a VSMM note."));
		}
	});
	register('duplicate', async (id, uri) => {
		const targetIds = notes.resolveTargetIds(id ?? notes.idForUri(uri ?? activeNoteUri()));
		if (targetIds.length) {
			await notes.duplicateNotes(targetIds);
		} else {
			throw new Error(vscode.l10n.t("Open or select a VSMM note."));
		}
	});
	register('pinFavorite', id => id === undefined ? undefined : notes.setFavorites(notes.resolveTargetIds(id), true));
	register('unpinFavorite', id => id === undefined ? undefined : notes.setFavorites(notes.resolveTargetIds(id), false));
	register('copyNoteLink', id => id === undefined ? undefined : notes.copyNoteLink(id));
	register('insertNoteLink', async (id, uri) => editor.insertNoteLink(await noteUri(id, uri)));
	register('openConverter', () => converter.open());
	register('copyMarkdown', async (id, uri) => editor.copy(await noteUri(id, uri), 'markdown'));
}
