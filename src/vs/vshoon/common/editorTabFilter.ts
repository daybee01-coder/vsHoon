/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Emitter, Event } from '../../base/common/event.js';
import { Disposable, IDisposable, markAsSingleton } from '../../base/common/lifecycle.js';
import { Schemas } from '../../base/common/network.js';
import { extname } from '../../base/common/resources.js';
import { URI } from '../../base/common/uri.js';
import { IContextKeyService, RawContextKey } from '../../platform/contextkey/common/contextkey.js';

/** The editor tab group an editor belongs to. */
export type VShoonEditorTabKind = 'main' | 'ssh' | 'sql' | 'vsmm' | 'htools';

/** Which editor tabs the tab bar shows. */
export type VShoonEditorTabFilterValue = VShoonEditorTabKind | 'all';

export const VSHOON_EDITOR_TAB_FILTERS: readonly VShoonEditorTabFilterValue[] = ['all', 'main', 'ssh', 'sql', 'vsmm', 'htools'];

/** `TerminalEditorInput.ID`: VSsh and WSL sessions open as terminals in the editor area. */
const TERMINAL_EDITOR_TYPE_ID = 'workbench.editors.terminal';
const SQL_LANGUAGE_ID = 'sql';
const VSMM_VIEW_TYPE_PREFIX = 'vshoon.vsmm.';
const HTOOLS_VIEW_TYPE_PREFIX = 'vshoon.htools.';
export const HTOOLS_BROWSER_ID_PREFIX = 'vshoon.htools.browser-';
const MAIN_THREAD_WEBVIEW_PREFIX = 'mainThreadWebview-';

/**
 * Side bar view containers that bring their editor tab group with them: the Explorer works on
 * main editors, VSsh on SSH terminals, DBConn on SQL editors, VSMM on notes/converter tabs,
 * and Htools on the full-screen Htools webview. Other containers leave the filter alone.
 */
const VIEW_CONTAINER_TAB_KINDS: ReadonlyMap<string, VShoonEditorTabKind> = new Map([
	['workbench.view.explorer', 'main'],
	['workbench.view.extension.vssh', 'ssh'],
	['workbench.view.extension.dbconn', 'sql'],
	['workbench.view.extension.vshoon-vsmm', 'vsmm'],
	['workbench.view.extension.vshoon-htools', 'htools']
]);

/** Holds the active filter for every editor group's tab bar and editor title toolbar. */
export const VSHOON_EDITOR_TAB_FILTER_CONTEXT = new RawContextKey<VShoonEditorTabFilterValue>('vshoonEditorTabFilter', 'all');

/** The part of an editor input the tab filter looks at. */
export interface IVShoonEditorTab {
	readonly typeId: string;
	readonly resource: URI | undefined;
	readonly editorId?: string;
	readonly viewType?: string;
}

interface ILanguageAwareEditorTab {
	getLanguageId(): string | undefined;
}

function isLanguageAware(editor: IVShoonEditorTab): editor is IVShoonEditorTab & ILanguageAwareEditorTab {
	return typeof (editor as Partial<ILanguageAwareEditorTab>).getLanguageId === 'function';
}

function hasPrefixedViewType(value: string | undefined, prefix: string): boolean {
	if (!value) {
		return false;
	}
	const normalized = value.startsWith(MAIN_THREAD_WEBVIEW_PREFIX)
		? value.slice(MAIN_THREAD_WEBVIEW_PREFIX.length)
		: value;
	return normalized.startsWith(prefix);
}

function isVsmmViewType(value: string | undefined): boolean {
	return hasPrefixedViewType(value, VSMM_VIEW_TYPE_PREFIX);
}

function isHtoolsViewType(value: string | undefined): boolean {
	return hasPrefixedViewType(value, HTOOLS_VIEW_TYPE_PREFIX);
}

export function isHtoolsBrowserResource(resource: URI | undefined): boolean {
	return resource?.scheme === Schemas.vscodeBrowser && resource.path.startsWith(`/${HTOOLS_BROWSER_ID_PREFIX}`);
}

export function isHtoolsEditor(editor: IVShoonEditorTab | undefined): boolean {
	return !!editor && (isHtoolsViewType(editor.editorId) || isHtoolsViewType(editor.viewType) || isHtoolsBrowserResource(editor.resource));
}

function normalizeFolderPrefix(path: string | undefined): string | undefined {
	if (!path) {
		return undefined;
	}
	const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
	if (!normalized) {
		return undefined;
	}
	return (normalized.startsWith('/') ? normalized : `/${normalized}`).toLowerCase();
}

function isWithinNormalizedFolder(resource: URI, normalizedRoot: string): boolean {
	if (resource.scheme !== 'file') {
		return false;
	}
	const lowerPath = resource.path.replace(/\\/g, '/').toLowerCase();
	return lowerPath.startsWith(`${normalizedRoot}/`);
}

function isVsmmResource(resource: URI | undefined, vsmmNotesRoot?: string): boolean {
	if (!resource) {
		return false;
	}
	const lowerPath = resource.path.toLowerCase();
	if (lowerPath.endsWith('.vsmm') || lowerPath.endsWith('.vsmm.md')) {
		return true;
	}
	if (vsmmNotesRoot && isWithinNormalizedFolder(resource, vsmmNotesRoot)) {
		return lowerPath.endsWith('.txt') || lowerPath.endsWith('.md');
	}
	return false;
}

/**
 * Text editors report their language (an untitled DBConn script has no `.sql` path),
 * custom/webview editors report their view/editor id, and other editors are recognised by resource.
 */
export function classifyVShoonEditorTab(editor: IVShoonEditorTab, vsmmNotesRoot?: string): VShoonEditorTabKind {
	if (editor.typeId === TERMINAL_EDITOR_TYPE_ID) {
		return 'ssh';
	}

	if (isHtoolsEditor(editor)) {
		return 'htools';
	}

	if (isVsmmViewType(editor.editorId) || isVsmmViewType(editor.viewType) || isVsmmResource(editor.resource, normalizeFolderPrefix(vsmmNotesRoot))) {
		return 'vsmm';
	}

	const languageId = isLanguageAware(editor) ? editor.getLanguageId() : undefined;
	if (languageId === SQL_LANGUAGE_ID || (editor.resource && extname(editor.resource).toLowerCase() === '.sql')) {
		return 'sql';
	}

	return 'main';
}

/** Window-wide editor tab filter. Renderer memory only: a reload shows all tabs again. */
export class VShoonEditorTabFilter extends Disposable {

	private readonly _onDidChange = this._register(new Emitter<void>());
	readonly onDidChange: Event<void> = this._onDidChange.event;

	private _filter: VShoonEditorTabFilterValue = 'all';
	private _lastVisibleTabBarFilter: VShoonEditorTabFilterValue = 'all';
	private _vsmmNotesRoot: string | undefined;

	get filter(): VShoonEditorTabFilterValue {
		return this._filter;
	}

	/** Hides the top editor tab bar while VSMM or Htools full-screen mode is active. */
	get hidesTabBar(): boolean {
		return this._filter === 'vsmm' || this._filter === 'htools';
	}

	get vsmmNotesRoot(): string | undefined {
		return this._vsmmNotesRoot;
	}

	setVsmmNotesRoot(folderPath: string | undefined): void {
		const normalized = normalizeFolderPrefix(folderPath);
		if (this._vsmmNotesRoot !== normalized) {
			this._vsmmNotesRoot = normalized;
			this._onDidChange.fire();
		}
	}

	setFilter(filter: VShoonEditorTabFilterValue): void {
		if (filter !== 'vsmm' && filter !== 'htools') {
			this._lastVisibleTabBarFilter = filter;
		}
		if (this._filter !== filter) {
			this._filter = filter;
			this._onDidChange.fire();
		}
	}

	isVisible(editor: IVShoonEditorTab): boolean {
		return this._filter === 'all' || classifyVShoonEditorTab(editor, this._vsmmNotesRoot) === this._filter;
	}

	/** Switches to the editor's group when it would otherwise be hidden, e.g. after Quick Open. */
	reveal(editor: IVShoonEditorTab): void {
		if (!this.isVisible(editor)) {
			this.setFilter(classifyVShoonEditorTab(editor, this._vsmmNotesRoot));
		}
	}

	/** Shows the editor tab group that goes with a side bar view container, restoring tabs when leaving VSMM/Htools. */
	showForViewContainer(viewContainerId: string): void {
		const kind = VIEW_CONTAINER_TAB_KINDS.get(viewContainerId);
		if (kind) {
			this.setFilter(kind);
		} else if (this.hidesTabBar) {
			this.setFilter(this._lastVisibleTabBarFilter);
		}
	}
}

export const vshoonEditorTabFilter = markAsSingleton(new VShoonEditorTabFilter());

/**
 * Mirrors the filter into an editor group's context so its title toolbar shows the
 * current choice, and calls back when the filter changes.
 */
export function bindVShoonEditorTabFilter(contextKeyService: IContextKeyService, onDidChange: () => void, filter = vshoonEditorTabFilter): IDisposable {
	const key = VSHOON_EDITOR_TAB_FILTER_CONTEXT.bindTo(contextKeyService);
	key.set(filter.filter);

	return filter.onDidChange(() => {
		key.set(filter.filter);
		onDidChange();
	});
}
