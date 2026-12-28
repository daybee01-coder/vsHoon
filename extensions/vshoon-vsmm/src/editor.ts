/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { basename } from 'node:path';
import * as vscode from 'vscode';
import { errorText, type NoteLinkTarget } from './notes';
import { ensureHeadingTitle, isTextNote, legacyPageExtension, noteName, pageExtension, readBlocks, textChange } from './page';
import type { EditorRequest, EditorResponse, ExportFormat, Snapshot } from './protocol';
import { configureWebview } from './webview';

export const editorId = 'vshoon.vsmm.blockNote';

export interface EditorLinkHost {
	readonly image: (uri: vscode.Uri, action: 'read' | 'save', value: string) => Promise<string>;
	readonly pickNoteLink: (excludeUri: vscode.Uri) => Promise<NoteLinkTarget | undefined>;
	readonly openNoteLink: (uid: string) => Promise<void>;
	readonly renameNote: (uri: vscode.Uri) => Promise<void>;
	readonly syncHeading: (uri: vscode.Uri, text: string) => Promise<void>;
	readonly saveWithoutHeadingSync: (document: vscode.TextDocument) => Promise<void>;
	readonly checkExternalChange: (uri: vscode.Uri) => Promise<void>;
}

export function isBlockNote(uri: vscode.Uri): boolean {
	const path = uri.path.toLowerCase();
	return path.endsWith(pageExtension) || path.endsWith(legacyPageExtension);
}

export async function openNote(uri: vscode.Uri, options?: { preserveFocus?: boolean }): Promise<void> {
	const showOptions = { preview: false, preserveFocus: options?.preserveFocus };
	if (isBlockNote(uri)) {
		await vscode.commands.executeCommand('vscode.openWith', uri, editorId, showOptions);
	} else {
		await vscode.window.showTextDocument(uri, showOptions);
	}
}

export class PageEditor implements vscode.CustomTextEditorProvider {
	private readonly sessions = new Map<string, EditorSession>();

	constructor(private readonly extensionUri: vscode.Uri, private readonly linkHost: EditorLinkHost) { }

	resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
		const key = document.uri.toString();
		const session = new EditorSession(document, panel, this.extensionUri, this.linkHost);
		this.sessions.set(key, session);
		const dispose = panel.onDidDispose(() => {
			dispose.dispose();
			session.dispose();
			if (this.sessions.get(key) === session) {
				this.sessions.delete(key);
			}
		});
	}

	async insertNoteLink(uri: vscode.Uri): Promise<void> {
		if (!isBlockNote(uri)) {
			throw new Error(vscode.l10n.t("Open a VSMM BlockNote document to insert a note hyperlink."));
		}
		await openNote(uri);
		const session = this.sessions.get(uri.toString());
		if (!session) {
			throw new Error(vscode.l10n.t("Could not open the VSMM editor."));
		}
		await session.promptAndInsertNoteLink();
	}

	reload(uri: vscode.Uri): void {
		const session = this.sessions.get(uri.toString());
		session?.forceReload();
	}

	async copy(uri: vscode.Uri, format: ExportFormat): Promise<void> {
		if (isBlockNote(uri)) {
			await openNote(uri);
			const session = this.sessions.get(uri.toString());
			if (!session) {
				throw new Error(vscode.l10n.t("Could not open the VSMM editor."));
			}
			session.export(format);
			return;
		}
		const content = (await vscode.workspace.openTextDocument(uri)).getText();
		if (isTextNote(uri.path)) {
			await vscode.env.clipboard.writeText(content);
			void vscode.window.showInformationMessage(vscode.l10n.t("Text copied to the clipboard."));
			return;
		}
		await copyMarkdown(content);
	}
}

class EditorSession implements vscode.Disposable {
	private static readonly autoSaveDelayMs = 600;
	private readonly listeners: vscode.Disposable;
	private readonly exports = new Map<number, ExportFormat>();
	private readonly legacy: boolean;
	private autoSaveTimer: ReturnType<typeof setTimeout> | undefined;
	private requests = 0;
	private ready = false;
	private disposed = false;
	private wasInactive = false;
	private queue = Promise.resolve();

	constructor(
		private readonly document: vscode.TextDocument,
		private readonly panel: vscode.WebviewPanel,
		extensionUri: vscode.Uri,
		private readonly linkHost: EditorLinkHost
	) {
		this.legacy = document.uri.path.toLowerCase().endsWith(legacyPageExtension);
		const messages = panel.webview.onDidReceiveMessage((message: EditorRequest) => {
			if (message && typeof message === 'object') {
				this.queue = this.queue.then(() => this.receive(message)).catch(error => this.fail(message, error));
			}
		});
		const updates = vscode.workspace.onDidChangeTextDocument(event => {
			if (event.document === document && event.contentChanges.length) {
				this.send(this.snapshot());
			}
		});
		const viewState = panel.onDidChangeViewState(event => {
			if (!event.webviewPanel.active) {
				this.wasInactive = true;
				this.queue = this.queue.then(() => this.flushOnLeave()).catch(() => undefined);
			} else if (this.wasInactive) {
				this.wasInactive = false;
				this.queue = this.queue.then(() => this.linkHost.checkExternalChange(this.document.uri)).catch(() => undefined);
			}
		});
		this.listeners = vscode.Disposable.from(messages, updates, viewState);
		configureWebview(panel.webview, extensionUri, 'editor', {
			format: this.legacy ? 'markdown' : 'blocks',
			name: noteName(basename(document.uri.fsPath)),
			size: vscode.l10n.t("Image Size"),
			width: vscode.l10n.t("Width (px)"),
			height: vscode.l10n.t("Height (px)"),
			original: vscode.l10n.t("Original Size"),
			ratio: vscode.l10n.t("Keep aspect ratio"),
			apply: vscode.l10n.t("Apply"),
			cancel: vscode.l10n.t("Cancel"),
			inline: vscode.l10n.t("Treat as Character"),
			block: vscode.l10n.t("Separate Block"),
			insert: vscode.l10n.t("Inline Image"),
			imageBlock: vscode.l10n.t("Image Block"),
			smaller: vscode.l10n.t("Shrink Image"),
			larger: vscode.l10n.t("Enlarge Image"),
			imageError: vscode.l10n.t("Could not attach image. Use PNG, JPEG, GIF or WebP up to 50 MiB in the notes folder."),
			loading: vscode.l10n.t("Loading Note…"),
			invalid: vscode.l10n.t("This note could not be loaded. Open the source to inspect the file."),
			legacy: vscode.l10n.t("This Markdown note contains formatting that needs the source editor."),
			source: vscode.l10n.t("Open Source"),
			reload: vscode.l10n.t("Reload File"),
			copy: vscode.l10n.t("Copy Unsaved Draft"),
			changed: vscode.l10n.t("The file changed while you were typing. Copy your unsaved draft before reloading."),
			insertNoteLinkTitle: vscode.l10n.t("Note Link"),
			insertNoteLinkSubtext: vscode.l10n.t("Attach a hyperlink to another VSMM note"),
			insertNoteLinkGroup: vscode.l10n.t("VSMM")
		});
	}

	dispose(): void {
		this.disposed = true;
		clearTimeout(this.autoSaveTimer);
		this.autoSaveTimer = undefined;
		this.listeners.dispose();
		this.exports.clear();
		if (this.document.isDirty) {
			void this.document.save();
		}
	}

	private scheduleAutoSave(): void {
		clearTimeout(this.autoSaveTimer);
		if (this.disposed) {
			return;
		}
		this.autoSaveTimer = setTimeout(() => {
			this.autoSaveTimer = undefined;
			if (!this.disposed) {
				this.queue = this.queue.then(() => this.linkHost.saveWithoutHeadingSync(this.document)).catch(() => undefined);
			}
		}, EditorSession.autoSaveDelayMs);
	}

	private async flushOnLeave(): Promise<void> {
		clearTimeout(this.autoSaveTimer);
		this.autoSaveTimer = undefined;
		if (this.document.isDirty) {
			await this.document.save();
		} else {
			await this.linkHost.syncHeading(this.document.uri, this.document.getText());
		}
	}

	private async ensureInitialHeading(): Promise<void> {
		const before = this.document.getText();
		const fallbackTitle = noteName(basename(this.document.uri.fsPath));
		const updated = ensureHeadingTitle(before, fallbackTitle, this.legacy);
		if (updated === undefined) {
			return;
		}
		const change = textChange(before, updated);
		const edit = new vscode.WorkspaceEdit();
		edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(change.start), this.document.positionAt(change.end)), change.text);
		if (await vscode.workspace.applyEdit(edit)) {
			await this.linkHost.saveWithoutHeadingSync(this.document);
		}
	}

	export(format: ExportFormat): void {
		const request = ++this.requests;
		this.exports.set(request, format);
		if (this.ready) {
			this.send({ type: 'export', request, format });
		}
	}

	async promptAndInsertNoteLink(): Promise<void> {
		const target = await this.linkHost.pickNoteLink(this.document.uri);
		if (target) {
			this.send({ type: 'insertLink', href: target.href, text: target.name });
		}
	}

	forceReload(): void {
		clearTimeout(this.autoSaveTimer);
		this.autoSaveTimer = undefined;
		if (this.ready) {
			this.send({ type: 'forceReload', document: this.snapshot() });
		}
	}

	private snapshot(): Snapshot {
		return { type: 'document', version: this.document.version, text: this.document.getText() };
	}

	private send(message: EditorResponse): void {
		void this.panel.webview.postMessage(message);
	}

	private async receive(message: EditorRequest): Promise<void> {
		switch (message.type) {
			case 'image':
				if (Number.isSafeInteger(message.request) && typeof message.value === 'string' && (message.action === 'save' || message.action === 'read')) {
					try {
						const value = await this.linkHost.image(this.document.uri, message.action, message.value);
						this.send({ type: 'image', request: message.request, value });
					} catch {
						this.send({ type: 'image', request: message.request });
					}
				}
				break;
			case 'ready':
				this.ready = true;
				await this.ensureInitialHeading();
				this.send(this.snapshot());
				for (const [request, format] of this.exports) {
					this.send({ type: 'export', request, format });
				}
				break;
			case 'edit':
				if (typeof message.text === 'string' && Number.isSafeInteger(message.version)) {
					await this.edit(message.version, message.text);
				}
				break;
			case 'save':
				clearTimeout(this.autoSaveTimer);
				this.autoSaveTimer = undefined;
				if (this.document.isDirty) {
					if (!await this.document.save()) {
						throw new Error(vscode.l10n.t("Could not save the note."));
					}
				} else {
					await this.linkHost.syncHeading(this.document.uri, this.document.getText());
				}
				break;
			case 'openSource':
				await vscode.commands.executeCommand('vscode.openWith', this.document.uri, 'default');
				break;
			case 'copyUnsaved':
				if (typeof message.text === 'string') {
					await vscode.env.clipboard.writeText(message.text);
					void vscode.window.showInformationMessage(vscode.l10n.t("Unsaved draft copied."));
				}
				break;
			case 'pickNoteLink':
				await this.promptAndInsertNoteLink();
				break;
			case 'openNoteLink':
				if (typeof message.uid === 'string' && message.uid) {
					await this.linkHost.openNoteLink(message.uid);
				}
				break;
			case 'openExternal':
				if (typeof message.url === 'string' && /^(?:https?:\/\/|mailto:)/i.test(message.url)) {
					await vscode.env.openExternal(vscode.Uri.parse(message.url));
				}
				break;
			case 'renameNote':
				await this.linkHost.renameNote(this.document.uri);
				break;
			case 'syncHeading':
				clearTimeout(this.autoSaveTimer);
				this.autoSaveTimer = undefined;
				if (this.document.isDirty) {
					await this.document.save();
				} else {
					await this.linkHost.syncHeading(this.document.uri, this.document.getText());
				}
				break;
			case 'exported':
				await this.copyResult(message);
				break;
		}
	}

	private async edit(version: number, text: string): Promise<void> {
		const snapshot = this.snapshot();
		if (text === snapshot.text) {
			this.send(snapshot);
			return;
		}
		if (version !== snapshot.version) {
			throw new Error(vscode.l10n.t("The file changed while you were typing. Copy your unsaved draft before reloading."));
		}
		if (!this.legacy) {
			readBlocks(text);
		}
		const change = textChange(snapshot.text, text);
		const edit = new vscode.WorkspaceEdit();
		edit.replace(this.document.uri, new vscode.Range(this.document.positionAt(change.start), this.document.positionAt(change.end)), change.text);
		if (!await vscode.workspace.applyEdit(edit)) {
			throw new Error(vscode.l10n.t("Could not apply the note edit. Copy your unsaved draft before reloading."));
		}
		this.scheduleAutoSave();
	}

	private fail(message: EditorRequest, error: unknown): void {
		if (message.type === 'edit') {
			this.send({ type: 'rejected', document: this.snapshot(), message: errorText(error) });
		} else {
			void vscode.window.showErrorMessage(vscode.l10n.t("VSMM: {0}", errorText(error)));
		}
	}

	private async copyResult(message: Extract<EditorRequest, { type: 'exported' }>): Promise<void> {
		const format = this.exports.get(message.request);
		this.exports.delete(message.request);
		if (!format) {
			return;
		}
		if (format === 'markdown' && typeof message.markdown === 'string') {
			await copyMarkdown(message.markdown);
		} else {
			throw new Error(vscode.l10n.t("Could not export the note."));
		}
	}
}

async function copyMarkdown(markdown: string): Promise<void> {
	await vscode.env.clipboard.writeText(markdown);
	void vscode.window.showInformationMessage(vscode.l10n.t("Markdown copied to the clipboard."));
}
