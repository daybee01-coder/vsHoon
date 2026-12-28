/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { NoteFormat } from './page';

export type { NoteFormat };

export interface NoteItem {
	readonly id: string;
	readonly uid: string;
	readonly name: string;
	readonly format: NoteFormat;
	readonly parent: string | null;
	readonly pinned: boolean;
	readonly hasChildren: boolean;
	readonly createdAt: number;
	readonly modifiedAt: number;
	readonly children: readonly NoteItem[];
}

export interface FavoriteItem {
	readonly id: string;
	readonly uid: string;
	readonly name: string;
	readonly format: NoteFormat;
	readonly breadcrumb: string;
}

export type InlineAction = 'newNote' | 'newChildNote' | 'rename';
export type ExportFormat = 'markdown';
export type TemplateFormat = 'html' | 'md' | 'text' | 'unicode' | 'json';
export type NoteSortBy = 'name' | 'created' | 'modified';
export type NoteSortDirection = 'asc' | 'desc';

export interface NoteSortOption {
	readonly by: NoteSortBy;
	readonly direction: NoteSortDirection;
}

export type TreeRequest =
	| { type: 'ready' }
	| { type: 'list'; root: string; request: number }
	| { type: 'submit'; root: string; action: InlineAction; id: string; name: string; format?: NoteFormat }
	| { type: 'move'; root: string; ids: readonly string[]; targetParent: string | null }
	| { type: 'duplicate'; root: string; ids: readonly string[]; targetParent?: string | null }
	| { type: 'open'; root: string; id: string; preserveFocus?: boolean }
	| { type: 'delete'; root: string; ids: readonly string[] }
	| { type: 'pin'; root: string; ids: readonly string[]; pinned: boolean }
	| { type: 'copyLink'; root: string; id: string }
	| { type: 'copyMarkdown'; root: string; id: string }
	| { type: 'convertFormat'; root: string; id: string; format: NoteFormat }
	| { type: 'reloadNote'; root: string; id: string }
	| { type: 'reloadAll'; root: string }
	| { type: 'setSort'; sort: NoteSortOption }
	| { type: 'selection'; root: string; ids: readonly string[] }
	| { type: 'openConverter' }
	| { type: 'chooseFolder' };

export type TreeResponse =
	| { type: 'root'; root?: string; label?: string; sort?: NoteSortOption }
	| { type: 'tree'; root: string; notes: readonly NoteItem[]; favorites: readonly FavoriteItem[]; defaultName: string; sort: NoteSortOption; request: number }
	| { type: 'invalidate' }
	| { type: 'begin'; action: InlineAction; id?: string; defaultName?: string; format?: NoteFormat }
	| { type: 'reveal'; id: string; ids?: readonly string[]; previous?: string; focus: boolean }
	| { type: 'activeNote'; id?: string }
	| { type: 'failed'; message: string; inline: boolean };

export interface Snapshot {
	readonly type: 'document';
	readonly text: string;
	readonly version: number;
}

export type EditorRequest =
	| { type: 'image'; request: number; action: 'read' | 'save'; value: string }
	| { type: 'ready' }
	| { type: 'edit'; text: string; version: number }
	| { type: 'save' }
	| { type: 'openSource' }
	| { type: 'copyUnsaved'; text: string }
	| { type: 'pickNoteLink' }
	| { type: 'openNoteLink'; uid: string }
	| { type: 'openExternal'; url: string }
	| { type: 'renameNote' }
	| { type: 'syncHeading' }
	| { type: 'exported'; request: number; markdown?: string; title?: string; html?: string };

export type EditorResponse =
	| { type: 'image'; request: number; value?: string }
	| Snapshot
	| { type: 'forceReload'; document: Snapshot }
	| { type: 'rejected'; document: Snapshot; message: string }
	| { type: 'export'; request: number; format: ExportFormat }
	| { type: 'insertLink'; href: string; text: string };

export type ConverterRequest =
	| { type: 'ready' }
	| { type: 'copy'; text: string }
	| { type: 'saveNote'; markdown?: string; content?: string; format?: NoteFormat };

export type ConverterResponse =
	| { type: 'init'; hasFolder: boolean };
