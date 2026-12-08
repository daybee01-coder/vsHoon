/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomBytes } from 'node:crypto';
import { lstat, readdir, readFile, realpath, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import * as vscode from 'vscode';
import {
	addNoteToMeta,
	buildNoteTree,
	canReparent,
	collectSubtreesIds,
	compareNoteNames,
	defaultSortOption,
	displayName,
	duplicateNoteName,
	emptyMeta,
	findNoteByUid,
	hasSiblingWithName,
	metaFileName,
	normalizeSortOption,
	noteBreadcrumb,
	parseMeta,
	reconcileMeta,
	removeNotesFromMeta,
	renameNoteInMeta,
	reparentNote,
	serializeMeta,
	setFavoriteInMeta,
	siblingNoteNames,
	topLevelSelectedIds,
	type NoteFileTimestamps,
	type NotesMeta
} from './hierarchy';
import { buildNoteFileName, defaultNoteName, extractHeadingTitle, extractNoteFilePrefix, formatNoteFilePrefix, isTextNote, legacyPageExtension, newPage, noteContentToPlainText, noteFormat, noteLinkHref, noteName, noteSuffix, pageExtension, plainTextToBlocksDocument, replaceHeadingTitle, resolveNewNoteTarget, resolveRenameTarget, sanitizeHeadingFileName, stripNoteFilePrefix, textChange, textPageExtension, validName } from './page';
import type { InlineAction, NoteFormat, NoteSortOption, TreeRequest, TreeResponse } from './protocol';
import { configureWebview } from './webview';

export const viewId = 'vshoon.vsmm.notes';
const folderKey = 'notesFolder';
const sortKey = 'notesSort';
const statConcurrency = 16;

export interface NoteLinkTarget {
	readonly id: string;
	readonly uid: string;
	readonly name: string;
	readonly href: string;
}

export class Notes implements vscode.WebviewViewProvider, vscode.Disposable {
	private folder: string | undefined;
	private picker: Promise<void> | undefined;
	private watcher: vscode.Disposable | undefined;
	private readonly tabListener: vscode.Disposable;
	private view: vscode.WebviewView | undefined;
	private pendingAction: { action: InlineAction; id?: string; format?: NoteFormat } | undefined;
	private ready = false;
	private meta: NotesMeta = emptyMeta();
	private metaQueue: Promise<unknown> = Promise.resolve();
	private readonly syncingPaths = new Set<string>();
	private sort: NoteSortOption = defaultSortOption;
	private selectedIds: string[] = [];
	private activeTextNote: boolean | undefined;

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly openNote: (uri: vscode.Uri, options?: { preserveFocus?: boolean }) => Promise<void>,
		private readonly openConverter: () => void,
		private readonly copyMarkdownHandler: (uri: vscode.Uri) => Promise<void>
	) {
		this.sort = normalizeSortOption(context.globalState.get<NoteSortOption>(sortKey));
		this.setFolder(context.globalState.get<string>(folderKey));
		this.tabListener = vscode.Disposable.from(
			vscode.window.tabGroups.onDidChangeTabs(() => this.sendActiveNote()),
			vscode.window.tabGroups.onDidChangeTabGroups(() => this.sendActiveNote()),
			vscode.window.onDidChangeActiveTextEditor(() => this.sendActiveNote()),
			vscode.workspace.onDidSaveTextDocument(document => {
				void this.syncFilenameFromHeading(document.uri, document.getText());
				if (this.folder && isWithin(this.folder, document.uri.fsPath) && this.sort.by === 'modified') {
					this.refresh();
				}
			})
		);
	}

	dispose(): void {
		this.watcher?.dispose();
		this.tabListener.dispose();
	}

	hasFolder(): boolean {
		return !!this.folder;
	}

	resolveWebviewView(view: vscode.WebviewView): void {
		this.view = view;
		this.ready = false;
		const messages = view.webview.onDidReceiveMessage((request: TreeRequest) => this.receive(request));
		const dispose = view.onDidDispose(() => {
			messages.dispose();
			dispose.dispose();
			if (this.view === view) {
				this.view = undefined;
				this.ready = false;
			}
		});
		configureWebview(view.webview, this.context.extensionUri, 'tree', {
			tree: vscode.l10n.t("VSMM Notes"),
			choose: vscode.l10n.t("Choose Notes Folder"),
			chooseMessage: vscode.l10n.t("Choose a folder for your VSMM notes."),
			empty: vscode.l10n.t("No notes yet. Click New Note to start."),
			emptyFavorites: vscode.l10n.t("Right-click a note to pin it here."),
			emptySearch: vscode.l10n.t("No matching notes."),
			searchPlaceholder: vscode.l10n.t("Search notes…"),
			clearSearch: vscode.l10n.t("Clear search"),
			newNote: vscode.l10n.t("New Note"),
			newTextNote: vscode.l10n.t("New Text Note"),
			newChildNote: vscode.l10n.t("New Sub-note"),
			newChildTextNote: vscode.l10n.t("New Sub-text Note"),
			converter: vscode.l10n.t("Template Converter"),
			favoritesSection: vscode.l10n.t("Favorites"),
			notesSection: vscode.l10n.t("Notes"),
			resizeSections: vscode.l10n.t("Resize Favorites and Notes sections"),
			addSubNote: vscode.l10n.t("Add sub-note"),
			addSubTextNote: vscode.l10n.t("Add text sub-note"),
			pinFavorite: vscode.l10n.t("Pin to Favorites"),
			unpinFavorite: vscode.l10n.t("Unpin from Favorites"),
			deleteNote: vscode.l10n.t("Delete note"),
			rename: vscode.l10n.t("Rename"),
			convertToText: vscode.l10n.t("Convert to Text Note (.txt)"),
			convertToMarkdown: vscode.l10n.t("Convert to Markdown Note (.md)"),
			duplicate: vscode.l10n.t("Duplicate"),
			copy: vscode.l10n.t("Copy"),
			cut: vscode.l10n.t("Cut"),
			paste: vscode.l10n.t("Paste"),
			pasteToRoot: vscode.l10n.t("Paste to Root"),
			copyNoteLink: vscode.l10n.t("Copy Note Link"),
			copyMarkdown: vscode.l10n.t("Copy as Markdown"),
			copyText: vscode.l10n.t("Copy Text"),
			moreActions: vscode.l10n.t("More actions"),
			formatMarkdown: vscode.l10n.t("Markdown note (.md)"),
			formatText: vscode.l10n.t("Plain text note (.txt)"),
			sortLabel: vscode.l10n.t("Sort"),
			sortByName: vscode.l10n.t("Name (1→A→가)"),
			sortByCreated: vscode.l10n.t("Created Date"),
			sortByModified: vscode.l10n.t("Modified Date"),
			sortAsc: vscode.l10n.t("Ascending"),
			sortDesc: vscode.l10n.t("Descending"),
			selectedCount: vscode.l10n.t("{0} selected"),
			clearSelection: vscode.l10n.t("Clear selection"),
			name: vscode.l10n.t("Name")
		});
	}

	async inline(action: InlineAction, id?: string, format: NoteFormat = 'markdown'): Promise<void> {
		await vscode.commands.executeCommand(viewId + '.focus');
		if (!this.folder && action !== 'rename') {
			await this.chooseFolder();
		}
		if (!this.folder) {
			return;
		}
		const parentId = action === 'newChildNote' && id ? id : null;
		const defaultName = action === 'rename' ? undefined : this.nextDefaultName(this.meta, format, parentId);
		if (this.ready) {
			this.send({ type: 'begin', action, id, defaultName, format });
		} else {
			this.pendingAction = { action, id, format };
		}
	}

	chooseFolder(): Promise<void> {
		this.picker ??= this.pickFolder().finally(() => this.picker = undefined);
		return this.picker;
	}

	private async pickFolder(): Promise<void> {
		const [chosen] = await vscode.window.showOpenDialog({
			title: vscode.l10n.t("Choose VSMM Notes Folder"),
			openLabel: vscode.l10n.t("Use This Folder"),
			defaultUri: vscode.Uri.file(this.folder ?? homedir()),
			canSelectFiles: false,
			canSelectFolders: true,
			canSelectMany: false
		}) ?? [];
		if (chosen?.scheme !== 'file') {
			return;
		}
		const folder = await realpath(chosen.fsPath);
		await readdir(folder);
		await this.context.globalState.update(folderKey, folder);
		this.setFolder(folder);
	}

	resolveTargetIds(id?: string): string[] {
		if (id) {
			if (this.selectedIds.includes(id)) {
				return [...this.selectedIds];
			}
			return [id];
		}
		return [...this.selectedIds];
	}

	private setFolder(folder: string | undefined): void {
		this.folder = folder;
		this.meta = emptyMeta();
		this.selectedIds = [];
		this.watcher?.dispose();
		this.watcher = undefined;
		void vscode.commands.executeCommand('setContext', 'vshoon.vsmm.hasFolder', !!folder);
		void Promise.resolve(vscode.commands.executeCommand('_vshoon.editorTabs.setVsmmFolder', folder)).catch(() => undefined);
		if (folder) {
			const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(folder), '**/*'), false, true, false);
			const onChange = (uri: vscode.Uri) => {
				if (basename(uri.fsPath) !== metaFileName) {
					this.refresh();
				}
			};
			this.watcher = vscode.Disposable.from(watcher, watcher.onDidCreate(onChange), watcher.onDidDelete(onChange));
		}
		this.sendRoot();
	}

	private sendRoot(): void {
		this.send({ type: 'root', root: this.folder, label: this.folder && (basename(this.folder) || this.folder), sort: this.sort });
		this.sendActiveNote();
	}

	private sendActiveNote(): void {
		const tab = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
		const uri = tab instanceof vscode.TabInputCustom
			? tab.uri
			: tab instanceof vscode.TabInputText
				? tab.uri
				: vscode.window.activeTextEditor?.document.uri;
		const activeId = this.folder && uri?.scheme === 'file' && isWithin(this.folder, uri.fsPath)
			? relative(this.folder, uri.fsPath).split(sep).join('/')
			: undefined;
		const nextActiveTextNote = !!activeId && isTextNote(activeId);
		if (this.activeTextNote !== nextActiveTextNote) {
			this.activeTextNote = nextActiveTextNote;
			void vscode.commands.executeCommand('setContext', 'vshoon.vsmm.activeTextNote', nextActiveTextNote);
		}
		if (!this.ready || !this.folder) {
			return;
		}
		this.send({ type: 'activeNote', id: activeId });
	}

	refresh(): void {
		this.send({ type: 'invalidate' });
	}

	private send(message: TreeResponse): void {
		void this.view?.webview.postMessage(message);
	}

	private async receive(request: TreeRequest): Promise<void> {
		if (!request || typeof request !== 'object') {
			return;
		}
		try {
			if (request.type === 'ready') {
				this.ready = true;
				this.sendRoot();
				if (this.pendingAction) {
					const pendingFormat = this.pendingAction.format ?? 'markdown';
					const parentId = this.pendingAction.action === 'newChildNote' && this.pendingAction.id ? this.pendingAction.id : null;
					const defaultName = this.pendingAction.action === 'rename' ? undefined : this.nextDefaultName(this.meta, pendingFormat, parentId);
					this.send({ type: 'begin', ...this.pendingAction, defaultName, format: pendingFormat });
					this.pendingAction = undefined;
				}
				return;
			}
			if (request.type === 'chooseFolder') {
				await this.chooseFolder();
				return;
			}
			if (request.type === 'openConverter') {
				this.openConverter();
				return;
			}
			if (request.type === 'setSort') {
				this.sort = normalizeSortOption(request.sort);
				await this.context.globalState.update(sortKey, this.sort);
				this.refresh();
				return;
			}
			const root = this.folder;
			if (!root || root !== request.root) {
				return;
			}
			switch (request.type) {
				case 'list': {
					if (!Number.isSafeInteger(request.request)) {
						return;
					}
					const { meta, timestamps } = await this.syncMetaWithStats(root);
					if (root === this.folder) {
						const { notes, favorites } = buildNoteTree(meta, timestamps, this.sort);
						this.send({ type: 'tree', root, notes, favorites, defaultName: this.nextDefaultName(meta), sort: this.sort, request: request.request });
						this.sendActiveNote();
					}
					break;
				}
				case 'open': {
					const uri = await this.noteUri(request.id);
					if (uri) {
						await this.openNote(uri, { preserveFocus: request.preserveFocus === true });
						this.sendActiveNote();
					}
					break;
				}
				case 'submit':
					await this.submit(root, request.action, request.id, request.name, request.format);
					break;
				case 'move':
					await this.moveMany(root, request.ids, request.targetParent);
					break;
				case 'duplicate':
					await this.duplicateNotes(request.ids, request.targetParent);
					break;
				case 'delete':
					await this.trashMany(request.ids);
					break;
				case 'pin':
					await this.setFavorites(request.ids, request.pinned);
					break;
				case 'copyLink':
					await this.copyNoteLink(request.id);
					break;
				case 'copyMarkdown': {
					const uri = await this.noteUri(request.id);
					if (uri) {
						await this.copyMarkdownHandler(uri);
					}
					break;
				}
				case 'convertFormat':
					if (request.format === 'text' || request.format === 'markdown') {
						await this.convertFormat(request.id, request.format);
					}
					break;
				case 'selection':
					if (Array.isArray(request.ids)) {
						this.selectedIds = request.ids.filter((id): id is string => typeof id === 'string' && !!id);
					}
					break;
			}
		} catch (error) {
			this.send({ type: 'failed', message: errorText(error), inline: request.type === 'submit' });
		}
	}

	private queueMeta<T>(task: () => Promise<T>): Promise<T> {
		const next = this.metaQueue.then(task, task);
		this.metaQueue = next.then(() => undefined, () => undefined);
		return next;
	}

	private async syncMeta(root: string): Promise<NotesMeta> {
		const { meta } = await this.syncMetaWithStats(root);
		return meta;
	}

	private async syncMetaWithStats(root: string): Promise<{ meta: NotesMeta; timestamps: Map<string, NoteFileTimestamps> }> {
		return this.queueMeta(async () => {
			const [discovered, stored] = await Promise.all([this.scanNotes(root), this.readMetaFile(root)]);
			const [{ meta, changed }, timestamps] = await Promise.all([
				Promise.resolve(reconcileMeta(stored, discovered, generateUid)),
				this.collectTimestamps(root, discovered)
			]);
			if (root === this.folder) {
				this.meta = meta;
			}
			if (changed) {
				await this.writeMetaFile(root, meta);
			}
			return { meta, timestamps };
		});
	}

	private async collectTimestamps(root: string, ids: readonly string[]): Promise<Map<string, NoteFileTimestamps>> {
		const timestamps = new Map<string, NoteFileTimestamps>();
		let index = 0;
		const worker = async () => {
			while (index < ids.length) {
				const id = ids[index++];
				try {
					const info = await lstat(join(root, id));
					const modifiedAt = Number.isFinite(info.mtimeMs) ? info.mtimeMs : 0;
					const createdAt = Number.isFinite(info.birthtimeMs) && info.birthtimeMs > 0
						? info.birthtimeMs
						: (Number.isFinite(info.ctimeMs) && info.ctimeMs > 0 ? info.ctimeMs : modifiedAt);
					timestamps.set(id, { createdAt, modifiedAt });
				} catch {
					timestamps.set(id, { createdAt: 0, modifiedAt: 0 });
				}
			}
		};
		await Promise.all(Array.from({ length: Math.min(statConcurrency, ids.length) }, worker));
		return timestamps;
	}

	private async mutateMeta(root: string, mutate: (meta: NotesMeta) => NotesMeta): Promise<NotesMeta> {
		return this.queueMeta(async () => {
			const [discovered, stored] = await Promise.all([this.scanNotes(root), this.readMetaFile(root)]);
			const { meta: reconciled } = reconcileMeta(stored, discovered, generateUid);
			const updated = mutate(reconciled);
			if (root === this.folder) {
				this.meta = updated;
			}
			await this.writeMetaFile(root, updated);
			return updated;
		});
	}

	/**
	 * Performs a disk rename/conversion and updates `.vsmm-meta.json` atomically inside `metaQueue`
	 * so reconciliation sees the pre-rename hierarchy and preserves parent-child links, UID, and favorites.
	 */
	private async renameAndUpdateMeta(root: string, oldId: string, newId: string, applyRename: () => Promise<void>): Promise<NotesMeta> {
		return this.queueMeta(async () => {
			const [discovered, stored] = await Promise.all([this.scanNotes(root), this.readMetaFile(root)]);
			const { meta: reconciled } = reconcileMeta(stored, discovered, generateUid);
			await applyRename();
			const updated = renameNoteInMeta(reconciled, oldId, newId);
			if (root === this.folder) {
				this.meta = updated;
			}
			await this.writeMetaFile(root, updated);
			return updated;
		});
	}

	private async readMetaFile(root: string): Promise<NotesMeta> {
		try {
			const raw = await readFile(join(root, metaFileName), 'utf8');
			return parseMeta(raw);
		} catch {
			return emptyMeta();
		}
	}

	private async writeMetaFile(root: string, meta: NotesMeta): Promise<void> {
		await writeFile(join(root, metaFileName), serializeMeta(meta), 'utf8');
	}

	/** Scans the root folder recursively for note files (preserving legacy subfolder notes). */
	private async scanNotes(root: string): Promise<string[]> {
		const found: string[] = [];
		const walk = async (rel: string): Promise<void> => {
			const dir = rel ? join(root, rel) : root;
			let entries;
			try {
				entries = await readdir(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (entry.name.startsWith('.')) {
					continue;
				}
				const childRel = rel ? `${rel}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					await walk(childRel);
				} else if (entry.isFile() && noteSuffix(entry.name)) {
					found.push(childRel);
				}
			}
		};
		await walk('');
		return found;
	}

	private nextDefaultName(meta: NotesMeta = this.meta, format: NoteFormat = 'markdown', parentId: string | null = null): string {
		const existing = siblingNoteNames(meta, parentId, format);
		return defaultNoteName(new Date(), existing, format);
	}

	private async writeUniqueNoteFile(dir: string, name: string, extension: string, content: string): Promise<string> {
		for (let attempt = 0; attempt < 8; attempt++) {
			const targetPath = join(dir, buildNoteFileName(generateFilePrefix(), name, extension));
			try {
				await writeFile(targetPath, content, { flag: 'wx' });
				return targetPath;
			} catch (error) {
				if ((error as NodeJS.ErrnoException)?.code !== 'EEXIST') {
					throw error;
				}
			}
		}
		throw new Error(vscode.l10n.t("A note named “{0}” already exists.", name));
	}

	private async resolveUniqueTargetPath(dir: string, originalPath: string, name: string, extension: string): Promise<string> {
		const existingPrefix = extractNoteFilePrefix(basename(originalPath));
		const originalLower = originalPath.toLowerCase();
		for (let attempt = 0; attempt < 8; attempt++) {
			const prefix = attempt === 0 && existingPrefix ? existingPrefix : generateFilePrefix();
			const candidate = join(dir, buildNoteFileName(prefix, name, extension));
			if (candidate.toLowerCase() === originalLower) {
				return candidate;
			}
			const exists = await lstat(candidate).catch(error => {
				if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
					throw error;
				}
				return undefined;
			});
			if (!exists) {
				return candidate;
			}
		}
		throw new Error(vscode.l10n.t("A note named “{0}” already exists.", name));
	}

	/** Verifies that the webview path resolves to a real note file inside the active notes folder. */
	private async checkedNote(id: string): Promise<string> {
		const root = this.folder;
		if (!root || typeof id !== 'string' || !id || isAbsolute(id) || id.split('/').some(segment => !segment || segment === '.' || segment === '..' || /[\\:]/.test(segment))) {
			throw new Error(vscode.l10n.t("This item is outside the notes folder."));
		}
		const path = join(root, id);
		const [canonical, info] = await Promise.all([realpath(path), lstat(path)]);
		if (root !== this.folder || relative(path, canonical) || !info.isFile() || !noteSuffix(path)) {
			throw new Error(vscode.l10n.t("This item is unavailable."));
		}
		return path;
	}

	async noteUri(id: string): Promise<vscode.Uri | undefined> {
		if (typeof id !== 'string' || !id) {
			return undefined;
		}
		return vscode.Uri.file(await this.checkedNote(id));
	}

	idForUri(uri: vscode.Uri | undefined): string | undefined {
		if (!this.folder || uri?.scheme !== 'file' || !isWithin(this.folder, uri.fsPath) || !noteSuffix(uri.fsPath)) {
			return undefined;
		}
		return relative(this.folder, uri.fsPath).split(sep).join('/');
	}

	private async submit(root: string, action: InlineAction, id: string, input: string, preferredFormat?: NoteFormat): Promise<void> {
		if (typeof input !== 'string' || !['newNote', 'newChildNote', 'rename'].includes(action)) {
			throw new Error(vscode.l10n.t("This item is unavailable."));
		}
		const trimmed = input.trim();

		if (action === 'rename') {
			await this.renameOrConvertNote(root, id, trimmed, preferredFormat, true);
			return;
		}

		const resolved = resolveNewNoteTarget(trimmed, preferredFormat === 'text' ? 'text' : 'markdown');
		if (!validName(resolved.name)) {
			throw new Error(vscode.l10n.t("Enter a valid name of up to 200 characters."));
		}

		let parentId: string | null = null;
		if (action === 'newChildNote' && id) {
			await this.checkedNote(id);
			parentId = id;
		}

		const meta = await this.syncMeta(root);
		if (hasSiblingWithName(meta, parentId, resolved.name, resolved.format)) {
			throw new Error(vscode.l10n.t("A note named “{0}” already exists.", resolved.name));
		}

		const initialContent = resolved.format === 'text' ? '' : newPage(resolved.name);
		const targetPath = await this.writeUniqueNoteFile(root, resolved.name, resolved.extension, initialContent);

		const newId = relative(root, targetPath).split(sep).join('/');
		const uid = generateUid();
		await this.mutateMeta(root, meta => addNoteToMeta(meta, newId, parentId, uid));
		if (root === this.folder) {
			this.send({ type: 'reveal', id: newId, focus: false });
			await this.openNote(vscode.Uri.file(targetPath));
		}
	}

	async convertFormat(id: string, targetFormat: NoteFormat): Promise<void> {
		const root = this.folder;
		if (!root || !id) {
			return;
		}
		const originalPath = await this.checkedNote(id);
		const currentFormat = noteFormat(noteSuffix(originalPath));
		if (currentFormat === targetFormat) {
			return;
		}
		await this.renameOrConvertNote(root, id, displayName(id), targetFormat, false);
	}

	private async renameOrConvertNote(
		root: string,
		id: string,
		input: string,
		preferredFormat: NoteFormat | undefined,
		focusTree: boolean
	): Promise<void> {
		const originalPath = await this.checkedNote(id);
		const originalSuffix = noteSuffix(originalPath);
		const originalFormat = noteFormat(originalSuffix);
		const resolved = resolveRenameTarget(input, originalSuffix, preferredFormat);
		if (!validName(resolved.name)) {
			throw new Error(vscode.l10n.t("Enter a valid name of up to 200 characters."));
		}

		if (resolved.name === displayName(id) && resolved.format === originalFormat && resolved.extension.toLowerCase() === originalSuffix.toLowerCase()) {
			return;
		}

		const meta = await this.syncMeta(root);
		const parentId = meta.notes[id]?.parent ?? null;
		if (hasSiblingWithName(meta, parentId, resolved.name, resolved.format, id)) {
			throw new Error(vscode.l10n.t("A note named “{0}” already exists.", resolved.name));
		}

		const targetPath = await this.resolveUniqueTargetPath(dirname(originalPath), originalPath, resolved.name, resolved.extension);
		if (originalPath === targetPath) {
			return;
		}
		const newId = relative(root, targetPath).split(sep).join('/');
		const oldKey = originalPath.toLowerCase();
		const newKey = targetPath.toLowerCase();
		this.syncingPaths.add(oldKey);
		this.syncingPaths.add(newKey);
		try {
			await this.saveDirtyDocument(originalPath);
			if (resolved.format === originalFormat) {
				await this.renameAndUpdateMeta(root, id, newId, () => this.renameFile(originalPath, targetPath));
				await this.updateNoteHeading(targetPath, resolved.name);
				if (root === this.folder) {
					this.selectedIds = this.selectedIds.map(item => item === id ? newId : item);
					this.send({ type: 'reveal', id: newId, previous: id, focus: focusTree });
				}
				return;
			}

			const openState = this.tabStateForPath(originalPath);
			const openDoc = vscode.workspace.textDocuments.find(doc => doc.uri.scheme === 'file' && doc.uri.fsPath.toLowerCase() === oldKey);
			const sourceContent = openDoc ? openDoc.getText() : await readFile(originalPath, 'utf8');
			const convertedContent = resolved.format === 'text'
				? noteContentToPlainText(sourceContent, originalSuffix)
				: plainTextToBlocksDocument(sourceContent, resolved.name);

			await this.renameAndUpdateMeta(root, id, newId, async () => {
				if (oldKey !== newKey && await lstat(targetPath).catch(error => {
					if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
						throw error;
					}
					return undefined;
				})) {
					throw new Error(vscode.l10n.t("A note named “{0}” already exists.", resolved.name));
				}
				await writeFile(targetPath, convertedContent, { flag: 'wx' });
				try {
					await this.closeTabsForPaths([originalPath]);
					await unlink(originalPath);
				} catch (error) {
					await unlink(targetPath).catch(() => undefined);
					throw error;
				}
			});

			if (root === this.folder) {
				this.selectedIds = this.selectedIds.map(item => item === id ? newId : item);
				this.send({ type: 'reveal', id: newId, previous: id, focus: focusTree && !openState.wasOpen });
				if (openState.wasOpen) {
					await this.openNote(vscode.Uri.file(targetPath));
				}
			}
		} finally {
			this.syncingPaths.delete(oldKey);
			this.syncingPaths.delete(newKey);
		}
	}

	private tabStateForPath(filePath: string): { wasOpen: boolean; wasActive: boolean } {
		const target = vscode.Uri.file(filePath).toString();
		let wasOpen = false;
		let wasActive = false;
		for (const group of vscode.window.tabGroups.all) {
			for (const tab of group.tabs) {
				const input = tab.input;
				const uri = input instanceof vscode.TabInputCustom ? input.uri : input instanceof vscode.TabInputText ? input.uri : undefined;
				if (uri && uri.toString() === target) {
					wasOpen = true;
					if (tab.isActive && group.isActive) {
						wasActive = true;
					}
				}
			}
		}
		return { wasOpen, wasActive };
	}

	private async moveMany(root: string, ids: readonly string[], targetParent: string | null): Promise<void> {
		const cleanIds = ids.filter((id): id is string => typeof id === 'string' && !!id);
		if (!cleanIds.length) {
			return;
		}
		for (const id of cleanIds) {
			await this.checkedNote(id);
		}
		if (targetParent !== null) {
			await this.checkedNote(targetParent);
		}
		let moved: string[] = [];
		let firstConflictName: string | undefined;
		await this.mutateMeta(root, meta => {
			const roots = topLevelSelectedIds(meta, cleanIds);
			let next = meta;
			for (const id of roots) {
				if (!canReparent(next, id, targetParent)) {
					if (roots.length === 1) {
						throw new Error(vscode.l10n.t("A note cannot be moved inside itself or its sub-notes."));
					}
					continue;
				}
				const name = displayName(id);
				if (hasSiblingWithName(next, targetParent, name, noteFormat(id), id)) {
					if (roots.length === 1) {
						throw new Error(vscode.l10n.t("A note named “{0}” already exists.", name));
					}
					firstConflictName ??= name;
					continue;
				}
				next = reparentNote(next, id, targetParent);
				moved.push(id);
			}
			return next;
		});
		if (!moved.length && firstConflictName) {
			throw new Error(vscode.l10n.t("A note named “{0}” already exists.", firstConflictName));
		}
		if (root === this.folder && moved.length) {
			this.send({ type: 'reveal', id: moved[0], ids: moved, focus: true });
		}
	}

	async duplicateNotes(ids: readonly string[], targetParent?: string | null): Promise<void> {
		const root = this.folder;
		const cleanIds = ids.filter((id): id is string => typeof id === 'string' && !!id);
		if (!root || !cleanIds.length) {
			return;
		}
		for (const id of cleanIds) {
			await this.checkedNote(id);
		}
		if (targetParent !== undefined && targetParent !== null) {
			await this.checkedNote(targetParent);
		}
		const meta = await this.syncMeta(root);
		const roots = topLevelSelectedIds(meta, cleanIds);
		if (!roots.length) {
			return;
		}
		const siblingNamesCache = new Map<string, Set<string>>();
		const getSiblingNames = (parentId: string | null, format: NoteFormat): Set<string> => {
			const key = `${parentId ?? ''}\0${format}`;
			let names = siblingNamesCache.get(key);
			if (!names) {
				names = siblingNoteNames(meta, parentId, format);
				siblingNamesCache.set(key, names);
			}
			return names;
		};
		const copySuffix = vscode.l10n.t("copy");
		const createdEntries: Array<{ id: string; parent: string | null; uid: string }> = [];
		const createdRootIds: string[] = [];

		const childrenByParent = new Map<string, string[]>();
		for (const [id, entry] of Object.entries(meta.notes)) {
			if (entry.parent) {
				const list = childrenByParent.get(entry.parent);
				if (list) {
					list.push(id);
				} else {
					childrenByParent.set(entry.parent, [id]);
				}
			}
		}

		const duplicateSubtree = async (sourceId: string, destinationParent: string | null): Promise<string> => {
			const sourcePath = await this.checkedNote(sourceId);
			const suffix = noteSuffix(sourcePath) || pageExtension;
			const format = noteFormat(suffix);
			const isLegacy = suffix.toLowerCase() === legacyPageExtension;
			const openDoc = vscode.workspace.textDocuments.find(doc => doc.uri.scheme === 'file' && doc.uri.fsPath.toLowerCase() === sourcePath.toLowerCase());
			const sourceContent = openDoc ? openDoc.getText() : await readFile(sourcePath, 'utf8');

			const siblingNames = getSiblingNames(destinationParent, format);
			const copyName = duplicateNoteName(displayName(sourceId), siblingNames, copySuffix);
			siblingNames.add(copyName);
			const updatedContent = (isLegacy || suffix.toLowerCase() === pageExtension)
				? (replaceHeadingTitle(sourceContent, copyName, isLegacy) ?? sourceContent)
				: sourceContent;

			const targetPath = await this.writeUniqueNoteFile(root, copyName, suffix, updatedContent);
			const newId = relative(root, targetPath).split(sep).join('/');
			createdEntries.push({ id: newId, parent: destinationParent, uid: generateUid() });

			const children = [...(childrenByParent.get(sourceId) ?? [])].sort((a, b) => compareNoteNames(displayName(a), displayName(b)));
			for (const childId of children) {
				await duplicateSubtree(childId, newId);
			}
			return newId;
		};

		for (const rootId of roots) {
			const destinationParent = targetParent !== undefined ? targetParent : (meta.notes[rootId]?.parent ?? null);
			const createdId = await duplicateSubtree(rootId, destinationParent);
			createdRootIds.push(createdId);
		}

		await this.mutateMeta(root, current => {
			let next = current;
			for (const created of createdEntries) {
				next = addNoteToMeta(next, created.id, created.parent, created.uid);
			}
			return next;
		});

		if (root === this.folder && createdRootIds.length) {
			this.selectedIds = [...createdRootIds];
			this.send({ type: 'reveal', id: createdRootIds[0], ids: createdRootIds, focus: true });
		}
	}

	async setFavorites(ids: readonly string[], pinned: boolean): Promise<void> {
		const root = this.folder;
		const cleanIds = ids.filter((id): id is string => typeof id === 'string' && !!id);
		if (!root || !cleanIds.length) {
			return;
		}
		for (const id of cleanIds) {
			await this.checkedNote(id);
		}
		await this.mutateMeta(root, meta => {
			let next = meta;
			for (const id of cleanIds) {
				next = setFavoriteInMeta(next, id, pinned);
			}
			return next;
		});
		if (root === this.folder) {
			this.refresh();
		}
	}

	async trashMany(ids: readonly string[]): Promise<void> {
		const root = this.folder;
		const cleanIds = ids.filter((id): id is string => typeof id === 'string' && !!id);
		if (!root || !cleanIds.length) {
			return;
		}
		for (const id of cleanIds) {
			await this.checkedNote(id);
		}
		const meta = await this.syncMeta(root);
		const roots = topLevelSelectedIds(meta, cleanIds);
		const targets = collectSubtreesIds(meta, roots);
		if (!targets.length) {
			return;
		}
		const moveLabel = vscode.l10n.t("Move to Trash");
		let prompt: string;
		if (roots.length === 1) {
			const childCount = targets.length - 1;
			prompt = childCount > 0
				? vscode.l10n.t("Move “{0}” and its {1} sub-notes to the Trash?", displayName(roots[0]), childCount)
				: vscode.l10n.t("Move “{0}” to the Trash?", displayName(roots[0]));
		} else {
			prompt = targets.length > roots.length
				? vscode.l10n.t("Move {0} selected notes ({1} total including sub-notes) to the Trash?", roots.length, targets.length)
				: vscode.l10n.t("Move {0} selected notes to the Trash?", roots.length);
		}
		const answer = await vscode.window.showWarningMessage(prompt, { modal: true }, moveLabel);
		if (answer !== moveLabel || this.folder !== root) {
			return;
		}
		const resolvedPaths = await Promise.all(targets.map(targetId => this.checkedNote(targetId)));
		for (const filePath of resolvedPaths) {
			this.ensureClean(filePath);
		}
		await this.closeTabsForPaths(resolvedPaths);
		for (const filePath of resolvedPaths) {
			await vscode.workspace.fs.delete(vscode.Uri.file(filePath), { useTrash: true });
		}
		await this.mutateMeta(root, current => removeNotesFromMeta(current, targets));
		const removedSet = new Set(targets);
		this.selectedIds = this.selectedIds.filter(id => !removedSet.has(id));
		this.refresh();
	}

	private async closeTabsForPaths(paths: readonly string[]): Promise<void> {
		const targetSet = new Set(paths.map(filePath => vscode.Uri.file(filePath).toString()));
		const tabsToClose: vscode.Tab[] = [];
		for (const group of vscode.window.tabGroups.all) {
			for (const tab of group.tabs) {
				const input = tab.input;
				const uri = input instanceof vscode.TabInputCustom ? input.uri : input instanceof vscode.TabInputText ? input.uri : undefined;
				if (uri && targetSet.has(uri.toString())) {
					tabsToClose.push(tab);
				}
			}
		}
		if (tabsToClose.length) {
			await vscode.window.tabGroups.close(tabsToClose);
		}
	}

	async search(): Promise<void> {
		if (!this.folder) {
			await this.chooseFolder();
		}
		const root = this.folder;
		if (!root) {
			return;
		}
		const meta = await this.syncMeta(root);
		if (root !== this.folder) {
			return;
		}
		const pinnedSet = new Set(meta.favorites);
		const choices: (vscode.QuickPickItem & { id: string; name: string })[] = Object.keys(meta.notes).map(id => {
			const name = displayName(id);
			return {
				label: (pinnedSet.has(id) ? '$(star-full) ' : '$(file-text) ') + name,
				description: noteBreadcrumb(meta, id),
				id,
				name
			};
		}).sort((a, b) => compareNoteNames(a.name, b.name));

		const pick = await vscode.window.showQuickPick(choices, {
			placeHolder: vscode.l10n.t("Find a VSMM Note by Name"),
			matchOnDescription: true
		});
		if (pick && root === this.folder) {
			const uri = await this.noteUri(pick.id);
			if (uri) {
				this.send({ type: 'reveal', id: pick.id, focus: false });
				await this.openNote(uri);
			}
		}
	}

	async pickNoteForLink(excludeUri?: vscode.Uri): Promise<NoteLinkTarget | undefined> {
		const root = this.folder;
		if (!root) {
			void vscode.window.showInformationMessage(vscode.l10n.t("Choose a VSMM notes folder first."));
			return undefined;
		}
		const meta = await this.syncMeta(root);
		if (root !== this.folder) {
			return undefined;
		}
		const excludeId = excludeUri?.scheme === 'file' && isWithin(root, excludeUri.fsPath)
			? relative(root, excludeUri.fsPath).split(sep).join('/')
			: undefined;
		const pinnedSet = new Set(meta.favorites);
		const choices: (vscode.QuickPickItem & NoteLinkTarget)[] = Object.entries(meta.notes)
			.filter(([id]) => id !== excludeId)
			.map(([id, entry]) => {
				const name = displayName(id);
				return {
					label: (pinnedSet.has(id) ? '$(star-full) ' : '$(file-text) ') + name,
					description: noteBreadcrumb(meta, id),
					id,
					uid: entry.uid,
					name,
					href: noteLinkHref(entry.uid)
				};
			})
			.sort((a, b) => compareNoteNames(a.name, b.name));

		if (!choices.length) {
			void vscode.window.showInformationMessage(vscode.l10n.t("There are no other notes to link to."));
			return undefined;
		}

		const pick = await vscode.window.showQuickPick(choices, {
			title: vscode.l10n.t("Insert Note Hyperlink"),
			placeHolder: vscode.l10n.t("Select a note to link"),
			matchOnDescription: true
		});
		return pick ? { id: pick.id, uid: pick.uid, name: pick.name, href: pick.href } : undefined;
	}

	async copyNoteLink(id: string): Promise<void> {
		const root = this.folder;
		if (!root || !id) {
			return;
		}
		await this.checkedNote(id);
		const meta = await this.syncMeta(root);
		const entry = meta.notes[id];
		if (!entry) {
			throw new Error(vscode.l10n.t("This item is unavailable."));
		}
		const markdownLink = `[${displayName(id)}](${noteLinkHref(entry.uid)})`;
		await vscode.env.clipboard.writeText(markdownLink);
		void vscode.window.showInformationMessage(vscode.l10n.t("Note hyperlink copied to the clipboard."));
	}

	async openByUid(uid: string): Promise<void> {
		const root = this.folder;
		if (!root) {
			throw new Error(vscode.l10n.t("Choose a VSMM notes folder first."));
		}
		const meta = await this.syncMeta(root);
		const id = findNoteByUid(meta, uid);
		if (!id) {
			throw new Error(vscode.l10n.t("The linked note could not be found."));
		}
		const uri = await this.noteUri(id);
		if (!uri) {
			throw new Error(vscode.l10n.t("The linked note could not be found."));
		}
		this.send({ type: 'reveal', id, focus: false });
		await this.openNote(uri);
	}

	async createNoteFromMarkdown(markdown: string): Promise<void> {
		if (!this.folder) {
			await this.chooseFolder();
		}
		const root = this.folder;
		if (!root) {
			return;
		}
		const meta = await this.syncMeta(root);
		const stem = noteName(this.nextDefaultName(meta, 'markdown'));
		const content = markdown.trim() ? markdown : `# ${stem}\n`;
		const targetPath = await this.writeUniqueNoteFile(root, stem, legacyPageExtension, content);
		const newId = relative(root, targetPath).split(sep).join('/');
		await this.mutateMeta(root, current => addNoteToMeta(current, newId, null, generateUid()));
		if (root === this.folder) {
			this.send({ type: 'reveal', id: newId, focus: false });
			await this.openNote(vscode.Uri.file(targetPath));
		}
	}

	async createNoteFromText(text: string): Promise<void> {
		if (!this.folder) {
			await this.chooseFolder();
		}
		const root = this.folder;
		if (!root) {
			return;
		}
		const meta = await this.syncMeta(root);
		const stem = noteName(this.nextDefaultName(meta, 'text'));
		const targetPath = await this.writeUniqueNoteFile(root, stem, textPageExtension, text);
		const newId = relative(root, targetPath).split(sep).join('/');
		await this.mutateMeta(root, current => addNoteToMeta(current, newId, null, generateUid()));
		if (root === this.folder) {
			this.send({ type: 'reveal', id: newId, focus: false });
			await this.openNote(vscode.Uri.file(targetPath));
		}
	}

	async saveWithoutHeadingSync(document: vscode.TextDocument): Promise<void> {
		if (!document.isDirty) {
			return;
		}
		const key = document.uri.fsPath.toLowerCase();
		this.syncingPaths.add(key);
		try {
			await document.save();
		} finally {
			this.syncingPaths.delete(key);
		}
	}

	/** Renames a saved VSMM note file when its leading H1 heading changed. */
	async syncFilenameFromHeading(uri: vscode.Uri, text: string): Promise<void> {
		const root = this.folder;
		const id = this.idForUri(uri);
		if (!root || !id) {
			return;
		}
		const lowerPath = uri.path.toLowerCase();
		const isLegacy = lowerPath.endsWith(legacyPageExtension);
		if (!isLegacy && !lowerPath.endsWith(pageExtension)) {
			return;
		}
		const oldKey = uri.fsPath.toLowerCase();
		if (this.syncingPaths.has(oldKey)) {
			return;
		}
		const heading = extractHeadingTitle(text, isLegacy);
		const targetName = heading ? sanitizeHeadingFileName(heading) : undefined;
		const currentName = noteName(basename(uri.fsPath));
		if (!targetName || targetName === currentName) {
			return;
		}
		const meta = await this.syncMeta(root);
		const parentId = meta.notes[id]?.parent ?? null;
		if (hasSiblingWithName(meta, parentId, targetName, 'markdown', id)) {
			return;
		}
		const suffix = noteSuffix(uri.fsPath);
		const targetPath = await this.resolveUniqueTargetPath(dirname(uri.fsPath), uri.fsPath, targetName, suffix);
		const newKey = targetPath.toLowerCase();
		this.syncingPaths.add(oldKey);
		this.syncingPaths.add(newKey);
		try {
			const newId = relative(root, targetPath).split(sep).join('/');
			let applied = false;
			await this.renameAndUpdateMeta(root, id, newId, async () => {
				const edit = new vscode.WorkspaceEdit();
				edit.renameFile(uri, vscode.Uri.file(targetPath), { overwrite: false });
				if (!await vscode.workspace.applyEdit(edit)) {
					throw new Error('Rename not applied');
				}
				applied = true;
			});
			if (applied && root === this.folder) {
				this.selectedIds = this.selectedIds.map(item => item === id ? newId : item);
				this.send({ type: 'reveal', id: newId, previous: id, focus: false });
			}
		} catch {
			// Keep the saved document intact if the rename cannot be completed cleanly.
		} finally {
			this.syncingPaths.delete(oldKey);
			this.syncingPaths.delete(newKey);
		}
	}

	private async saveDirtyDocument(filePath: string): Promise<void> {
		const doc = vscode.workspace.textDocuments.find(item => item.uri.scheme === 'file' && item.uri.fsPath.toLowerCase() === filePath.toLowerCase());
		if (doc?.isDirty) {
			await doc.save();
		}
	}

	private async updateNoteHeading(filePath: string, title: string): Promise<void> {
		const lower = filePath.toLowerCase();
		const isLegacy = lower.endsWith(legacyPageExtension);
		if (!isLegacy && !lower.endsWith(pageExtension)) {
			return;
		}
		const openDoc = vscode.workspace.textDocuments.find(item => item.uri.scheme === 'file' && item.uri.fsPath.toLowerCase() === lower);
		if (openDoc) {
			const before = openDoc.getText();
			const after = replaceHeadingTitle(before, title, isLegacy);
			if (after !== undefined) {
				const change = textChange(before, after);
				const edit = new vscode.WorkspaceEdit();
				edit.replace(openDoc.uri, new vscode.Range(openDoc.positionAt(change.start), openDoc.positionAt(change.end)), change.text);
				if (await vscode.workspace.applyEdit(edit)) {
					await openDoc.save();
				}
			}
			return;
		}
		const before = await readFile(filePath, 'utf8');
		const after = replaceHeadingTitle(before, title, isLegacy);
		if (after !== undefined) {
			await writeFile(filePath, after, 'utf8');
		}
	}

	private async renameFile(from: string, to: string): Promise<void> {
		if (from === to) {
			return;
		}
		this.ensureClean(from);
		if (from.toLowerCase() !== to.toLowerCase() && await lstat(to).catch(error => {
			if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
				throw error;
			}
			return undefined;
		})) {
			throw new Error(vscode.l10n.t("A note named “{0}” already exists.", noteName(basename(to))));
		}
		const edit = new vscode.WorkspaceEdit();
		edit.renameFile(vscode.Uri.file(from), vscode.Uri.file(to), { overwrite: false });
		if (!await vscode.workspace.applyEdit(edit)) {
			throw new Error(vscode.l10n.t("Could not move or rename “{0}”.", stripNoteFilePrefix(basename(from))));
		}
	}

	private ensureClean(path: string): void {
		const dirty = (document: vscode.TextDocument | vscode.NotebookDocument) => document.isDirty && document.uri.scheme === 'file' && isWithin(path, document.uri.fsPath);
		if (vscode.workspace.textDocuments.some(dirty) || vscode.workspace.notebookDocuments.some(dirty)) {
			throw new Error(vscode.l10n.t("Save the affected notes before moving, renaming, or deleting them."));
		}
	}
}

function generateUid(): string {
	return randomBytes(6).toString('base64url');
}

function generateFilePrefix(): string {
	return formatNoteFilePrefix(randomBytes(4).toString('hex'));
}

function isWithin(parent: string, path: string): boolean {
	const local = relative(parent, path);
	return !isAbsolute(local) && local !== '..' && !local.startsWith('..' + sep);
}

export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
