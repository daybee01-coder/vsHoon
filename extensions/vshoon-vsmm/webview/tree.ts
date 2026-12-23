/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import type { FavoriteItem, InlineAction, NoteFormat, NoteItem, NoteSortBy, NoteSortOption, TreeRequest, TreeResponse } from '../src/protocol';
import { app, channel, labels } from './api';
import './tree.css';

interface TreeState {
	root?: string;
	selected: string;
	expanded: string[];
	favoritesHeight?: number;
	sort?: NoteSortOption;
}

interface NameEdit {
	action: InlineAction;
	id: string;
	name: string;
	originalName: string;
	format: NoteFormat;
	originalFormat: NoteFormat;
	error?: string;
	busy?: boolean;
	cancelled?: boolean;
}

interface ClipboardState {
	mode: 'copy' | 'cut';
	ids: string[];
}

const vscode = channel<TreeRequest, TreeState>();
app.setAttribute('data-vscode-context', '{"webviewSection":"root","entryId":"","preventDefaultContextMenuItems":true}');
const saved = vscode.getState();

let root = saved?.root;
let selected = saved?.selected ?? '';
let anchorId = selected;
let activeSection: 'favorites' | 'notes' = 'notes';
const selectedIds = new Set<string>(selected ? [selected] : []);
let activeNoteId: string | undefined;
const expanded = new Set<string>(saved?.expanded ?? []);
let favoritesHeight = typeof saved?.favoritesHeight === 'number' ? saved.favoritesHeight : undefined;
let sort: NoteSortOption = saved?.sort ?? { by: 'name', direction: 'asc' };

let notes: readonly NoteItem[] = [];
let favorites: readonly FavoriteItem[] = [];
const noteById = new Map<string, NoteItem>();
let searchQuery = '';
let editing: NameEdit | undefined;
let draggingIds: string[] = [];
let clipboard: ClipboardState | undefined;
let dropTarget: HTMLElement | undefined;
let openPopover: HTMLElement | undefined;
let openPopoverOwner: HTMLElement | undefined;
let request = 0;
let invalidation: ReturnType<typeof setTimeout> | undefined;
let error = '';
let focusAfterList = false;
let rendering = false;

function persist(): void {
	vscode.setState({ root, selected, expanded: [...expanded], favoritesHeight, sort });
}

function reload(): void {
	if (root) {
		vscode.postMessage({ type: 'list', root, request: ++request });
	}
}

function syncSelectionToHost(): void {
	if (root) {
		vscode.postMessage({ type: 'selection', root, ids: getSelectedNoteIds() });
	}
}

function indexNotes(items: readonly NoteItem[]): void {
	for (const item of items) {
		noteById.set(item.id, item);
		indexNotes(item.children);
	}
}

function expandAncestors(id: string): void {
	const seen = new Set<string>([id]);
	let current = noteById.get(id)?.parent ?? null;
	while (current && !seen.has(current)) {
		seen.add(current);
		expanded.add(current);
		current = noteById.get(current)?.parent ?? null;
	}
}

function isDescendantOf(candidateId: string, ancestorId: string): boolean {
	const seen = new Set<string>();
	let current: string | null = candidateId;
	while (current && !seen.has(current)) {
		if (current === ancestorId) {
			return true;
		}
		seen.add(current);
		current = noteById.get(current)?.parent ?? null;
	}
	return false;
}

function canMove(sourceId: string, targetParentId: string | null): boolean {
	const source = noteById.get(sourceId);
	if (!source) {
		return false;
	}
	if (targetParentId === null) {
		return source.parent !== null;
	}
	if (!noteById.has(targetParentId) || sourceId === targetParentId || source.parent === targetParentId) {
		return false;
	}
	return !isDescendantOf(targetParentId, sourceId);
}

function canMoveAny(sourceIds: readonly string[], targetParentId: string | null): boolean {
	return sourceIds.some(sourceId => canMove(sourceId, targetParentId));
}

function getSelectedNoteIds(): string[] {
	const valid: string[] = [];
	const seen = new Set<string>();
	for (const row of visibleRows()) {
		const id = row.dataset.id;
		if (id && selectedIds.has(id) && noteById.has(id) && !seen.has(id)) {
			seen.add(id);
			valid.push(id);
		}
	}
	for (const id of selectedIds) {
		if (noteById.has(id) && !seen.has(id)) {
			seen.add(id);
			valid.push(id);
		}
	}
	if (!valid.length && selected && noteById.has(selected)) {
		valid.push(selected);
	}
	return valid;
}

function resolveActionTargets(rowId: string): string[] {
	if (selectedIds.size > 1 && selectedIds.has(rowId)) {
		return getSelectedNoteIds();
	}
	return [rowId];
}

function formatCurrentDefaultName(format: NoteFormat = 'markdown', parentId: string | null = null): string {
	const now = new Date();
	const pad = (n: number) => String(n).padStart(2, '0');
	const ext = format === 'text' ? '.txt' : '.md';
	const base = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	const existing = new Set([...noteById.values()]
		.filter(item => item.parent === parentId && item.format === format)
		.map(item => item.name.toLowerCase()));
	let candidate = base;
	let suffix = 1;
	while (existing.has(candidate.toLowerCase())) {
		candidate = `${base}_${suffix++}`;
	}
	return `${candidate}${ext}`;
}

function swapInputExtension(value: string, format: NoteFormat): string {
	const ext = format === 'text' ? '.txt' : '.md';
	const stripped = value.replace(/(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i, '');
	return stripped ? `${stripped}${ext}` : value;
}

function detectInputFormat(value: string, fallback: NoteFormat): NoteFormat {
	const trimmed = value.trim().toLowerCase();
	if (trimmed.endsWith('.txt')) {
		return 'text';
	}
	if (trimmed.endsWith('.md') || trimmed.endsWith('.vsmm')) {
		return 'markdown';
	}
	return fallback;
}

function formatLabel(template: string, ...args: (string | number)[]): string {
	return template.replace(/\{(\d+)\}/g, (_m, i) => String(args[Number(i)] ?? ''));
}

type IconKind =
	| 'closed'
	| 'open'
	| 'note'
	| 'textNote'
	| 'newNote'
	| 'converter'
	| 'search'
	| 'clear'
	| 'plus'
	| 'star'
	| 'starFilled'
	| 'trash'
	| 'more'
	| 'sort'
	| 'check'
	| 'copy'
	| 'cut'
	| 'paste'
	| 'rename'
	| 'link'
	| 'reload'
	| 'spacer';

function icon(kind: IconKind): SVGSVGElement {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 16 16');
	svg.setAttribute('aria-hidden', 'true');
	svg.classList.add('icon', `icon-${kind}`);

	const addPath = (d: string, className?: string) => {
		const path = document.createElementNS(ns, 'path');
		path.setAttribute('d', d);
		if (className) {
			path.setAttribute('class', className);
		}
		svg.append(path);
	};

	const addCircle = (cx: string, cy: string, r: string) => {
		const circle = document.createElementNS(ns, 'circle');
		circle.setAttribute('cx', cx);
		circle.setAttribute('cy', cy);
		circle.setAttribute('r', r);
		circle.setAttribute('class', 'icon-dot');
		svg.append(circle);
	};

	switch (kind) {
		case 'closed':
			addPath('M6 4.25 9.75 8 6 11.75');
			break;
		case 'open':
			addPath('M4.25 6 8 9.75 11.75 6');
			break;
		case 'note':
			addPath('M4.25 2h7.5A1.25 1.25 0 0 1 13 3.25v10.25a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 3 13.5V3.25A1.25 1.25 0 0 1 4.25 2Z', 'icon-fill');
			addPath('M4.25 2h7.5A1.25 1.25 0 0 1 13 3.25v10.25a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 3 13.5V3.25A1.25 1.25 0 0 1 4.25 2Z');
			addPath('M8.25 2v4.6l1.5-1.15 1.5 1.15V2Z', 'icon-ribbon');
			addPath('M5.3 9.4h5.2M5.3 11.8h3.4', 'icon-detail');
			break;
		case 'textNote':
			addPath('M4.25 2h5.25L13 5.5v8a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 3 13.5V3.25A1.25 1.25 0 0 1 4.25 2Z', 'icon-fill');
			addPath('M4.25 2h5.25L13 5.5v8a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 3 13.5V3.25A1.25 1.25 0 0 1 4.25 2Z');
			addPath('M9.25 2v3.5H13', 'icon-detail');
			addPath('M5.3 8h5.4M5.3 10.2h5.4M5.3 12.4h3.5', 'icon-detail');
			break;
		case 'newNote':
			addPath('M3.5 3.25h5.5v9.5a1 1 0 0 1-1 1h-4.5a1.25 1.25 0 0 1-1.25-1.25v-8A1.25 1.25 0 0 1 3.5 3.25Z', 'icon-fill');
			addPath('M12.75 8.5v4a1.25 1.25 0 0 1-1.25 1.25h-8A1.25 1.25 0 0 1 2.25 12.5v-8A1.25 1.25 0 0 1 3.5 3.25h4');
			addPath('M11.65 2.4a1.25 1.25 0 0 1 1.77 1.77L7.7 9.9 5.3 10.5l.6-2.4 5.75-5.7Z');
			break;
		case 'converter':
			addPath('M3.25 5.25h9.25m0 0L9.9 2.75M12.5 5.25 9.9 7.75');
			addPath('M12.75 10.75H3.5m0 0 2.6-2.5M3.5 10.75l2.6 2.5');
			break;
		case 'search':
			addPath('M7.25 11.75a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9ZM13.5 13.5l-2.9-2.9');
			break;
		case 'clear':
			addPath('M4.5 4.5l7 7M11.5 4.5l-7 7');
			break;
		case 'plus':
			addPath('M8 3.5v9M3.5 8h9');
			break;
		case 'star':
			addPath('M8 2.25 9.65 5.6l3.7.54-2.68 2.61.63 3.69L8 10.7l-3.3 1.74.63-3.69L2.65 6.14l3.7-.54L8 2.25Z');
			break;
		case 'starFilled':
			addPath('M8 2.25 9.65 5.6l3.7.54-2.68 2.61.63 3.69L8 10.7l-3.3 1.74.63-3.69L2.65 6.14l3.7-.54L8 2.25Z', 'icon-solid');
			break;
		case 'trash':
			addPath('M2.75 4.5h10.5');
			addPath('M6 4.5V3.4a.9.9 0 0 1 .9-.9h2.2a.9.9 0 0 1 .9.9v1.1');
			addPath('M4.1 4.5l.65 8.15a1.2 1.2 0 0 0 1.2 1.1h4.1a1.2 1.2 0 0 0 1.2-1.1l.65-8.15');
			addPath('M6.75 7.25v3.75M9.25 7.25v3.75', 'icon-detail');
			break;
		case 'more':
			addCircle('8', '3.5', '1.15');
			addCircle('8', '8', '1.15');
			addCircle('8', '12.5', '1.15');
			break;
		case 'sort':
			addPath('M5 3.25v9.5M5 12.75 3 10.75M5 12.75 7 10.75');
			addPath('M11 12.75v-9.5M11 3.25 9 5.25M11 3.25 13 5.25');
			break;
		case 'check':
			addPath('M3.5 8.25 6.5 11.25 12.5 4.75');
			break;
		case 'copy':
			addPath('M5.5 5.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z');
			addPath('M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2');
			break;
		case 'cut':
			addPath('M5 5.25a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z');
			addPath('M5 14.25a1.75 1.75 0 1 0 0-3.5 1.75 1.75 0 0 0 0 3.5Z');
			addPath('M13 3.25 6.3 11.2M6.3 4.8l2.5 3M10.2 9.4l2.8 3.35');
			break;
		case 'paste':
			addPath('M5.5 3h5a1 1 0 0 1 1 1v.5h-7V4a1 1 0 0 1 1-1Z');
			addPath('M4 4.5h8a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z');
			break;
		case 'rename':
			addPath('M11.65 2.4a1.25 1.25 0 0 1 1.77 1.77L6.5 11.1 3.75 11.85l.75-2.75 7.15-6.7Z');
			addPath('M3 13.75h10', 'icon-detail');
			break;
		case 'link':
			addPath('M6.75 9.25 9.25 6.75');
			addPath('M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11');
			addPath('M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5');
			break;
		case 'reload':
			addPath('M13 8a5 5 0 1 1-1.35-3.42');
			addPath('M13 3.25v2.75h-2.75');
			break;
		case 'spacer':
			break;
	}
	return svg;
}

function visibleRows(section?: 'favorites' | 'notes'): HTMLElement[] {
	const all = Array.from(app.querySelectorAll<HTMLElement>('.row[data-id]'));
	return section ? all.filter(row => row.dataset.section === section) : all;
}

function rowFor(id: string, section?: 'favorites' | 'notes'): HTMLElement | undefined {
	const all = visibleRows();
	if (section) {
		const exact = all.find(row => row.dataset.id === id && row.dataset.section === section);
		if (exact) {
			return exact;
		}
	}
	return all.find(row => row.dataset.id === id && row.dataset.section === activeSection)
		?? all.find(row => row.dataset.id === id && row.dataset.section === 'notes')
		?? all.find(row => row.dataset.id === id);
}

function applySelectionVisuals(focus: boolean, section?: 'favorites' | 'notes'): void {
	for (const row of visibleRows()) {
		const id = row.dataset.id ?? '';
		const isSelected = selectedIds.has(id);
		row.tabIndex = -1;
		row.setAttribute('aria-selected', String(isSelected));
		row.classList.toggle('selected', isSelected);
	}
	const target = selected ? rowFor(selected, section) : undefined;
	if (target) {
		target.tabIndex = 0;
		if (focus) {
			target.focus();
		}
	} else {
		const first = visibleRows()[0];
		if (first) {
			first.tabIndex = 0;
		}
	}
	updateSelectionBar();
	persist();
	syncSelectionToHost();
}

function selectSingle(id: string, focus: boolean, section?: 'favorites' | 'notes'): void {
	selectedIds.clear();
	if (id) {
		selectedIds.add(id);
	}
	selected = id;
	anchorId = id;
	if (section) {
		activeSection = section;
	}
	applySelectionVisuals(focus, section);
}

function toggleSelection(id: string, focus: boolean, section?: 'favorites' | 'notes'): void {
	if (!id) {
		return;
	}
	if (selectedIds.has(id)) {
		selectedIds.delete(id);
		if (selected === id) {
			const remaining = getSelectedNoteIds();
			selected = remaining[remaining.length - 1] ?? '';
		}
	} else {
		selectedIds.add(id);
		selected = id;
	}
	anchorId = id;
	if (section) {
		activeSection = section;
	}
	applySelectionVisuals(focus, section);
}

function selectRange(targetId: string, focus: boolean, section?: 'favorites' | 'notes'): void {
	const rows = visibleRows(section);
	const targetIndex = rows.findIndex(row => row.dataset.id === targetId);
	if (targetIndex === -1) {
		selectSingle(targetId, focus, section);
		return;
	}
	const currentAnchor = anchorId || selected || targetId;
	let anchorIndex = rows.findIndex(row => row.dataset.id === currentAnchor);
	if (anchorIndex === -1) {
		anchorIndex = targetIndex;
		anchorId = targetId;
	}
	const from = Math.min(anchorIndex, targetIndex);
	const to = Math.max(anchorIndex, targetIndex);
	selectedIds.clear();
	for (let i = from; i <= to; i++) {
		const rowId = rows[i].dataset.id;
		if (rowId) {
			selectedIds.add(rowId);
		}
	}
	selected = targetId;
	if (section) {
		activeSection = section;
	}
	applySelectionVisuals(focus, section);
}

function selectAllVisible(): void {
	const rows = visibleRows('notes');
	const targetRows = rows.length ? rows : visibleRows();
	selectedIds.clear();
	for (const row of targetRows) {
		if (row.dataset.id) {
			selectedIds.add(row.dataset.id);
		}
	}
	if (targetRows.length && (!selected || !selectedIds.has(selected))) {
		selected = targetRows[0].dataset.id ?? '';
		anchorId = selected;
	}
	activeSection = 'notes';
	applySelectionVisuals(true, 'notes');
}

function updateSelectionBar(): void {
	const bar = app.querySelector<HTMLElement>('.selection-bar');
	if (!bar) {
		return;
	}
	const count = getSelectedNoteIds().length;
	bar.hidden = count <= 1;
	const label = bar.querySelector<HTMLElement>('.selection-count');
	if (label) {
		label.textContent = formatLabel(labels.selectedCount ?? '{0} selected', count);
	}
}

function closePopover(restoreFocus = false): void {
	const owner = openPopoverOwner;
	openPopover?.remove();
	openPopover = undefined;
	openPopoverOwner = undefined;
	if (restoreFocus) {
		owner?.focus();
	}
}

interface PopoverEntry {
	readonly type: 'item';
	readonly label: string;
	readonly icon?: IconKind;
	readonly shortcut?: string;
	readonly checked?: boolean;
	readonly danger?: boolean;
	readonly disabled?: boolean;
	readonly onSelect: () => void;
}

type PopoverItem = PopoverEntry | { readonly type: 'divider' };

type PopoverAnchor = HTMLElement | { readonly x: number; readonly y: number; readonly owner?: HTMLElement };

function showPopover(anchor: PopoverAnchor, items: readonly PopoverItem[], ariaLabel: string): void {
	const anchorEl = anchor instanceof HTMLElement ? anchor : undefined;
	if (anchorEl && openPopover && openPopoverOwner === anchorEl) {
		closePopover();
		return;
	}
	closePopover();

	const menu = document.createElement('div');
	menu.className = 'popover-menu';
	menu.setAttribute('role', 'menu');
	menu.setAttribute('aria-label', ariaLabel);

	for (const entry of items) {
		if (entry.type === 'divider') {
			const divider = document.createElement('div');
			divider.className = 'popover-divider';
			divider.setAttribute('role', 'separator');
			menu.append(divider);
			continue;
		}
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'popover-item';
		btn.classList.toggle('danger', !!entry.danger);
		btn.classList.toggle('checked', !!entry.checked);
		btn.disabled = !!entry.disabled;
		btn.setAttribute('role', 'menuitem');

		if (entry.icon) {
			btn.append(icon(entry.icon));
		}
		const text = document.createElement('span');
		text.className = 'popover-label';
		text.textContent = entry.label;
		btn.append(text);

		if (entry.shortcut) {
			const kbd = document.createElement('span');
			kbd.className = 'popover-shortcut';
			kbd.textContent = entry.shortcut;
			btn.append(kbd);
		}
		if (entry.checked) {
			const check = icon('check');
			check.classList.add('popover-check');
			btn.append(check);
		}

		btn.addEventListener('click', event => {
			event.stopPropagation();
			closePopover();
			entry.onSelect();
		});
		menu.append(btn);
	}

	menu.addEventListener('keydown', event => {
		const buttons = Array.from(menu.querySelectorAll<HTMLButtonElement>('.popover-item:not(:disabled)'));
		const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			closePopover(true);
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			event.stopPropagation();
			buttons[(idx + 1) % buttons.length]?.focus();
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			event.stopPropagation();
			buttons[(idx - 1 + buttons.length) % buttons.length]?.focus();
		}
	});

	document.body.append(menu);
	const menuRect = menu.getBoundingClientRect();
	const margin = 6;
	let left: number;
	let top: number;
	if (anchor instanceof HTMLElement) {
		const anchorRect = anchor.getBoundingClientRect();
		left = anchorRect.right - menuRect.width;
		if (left < margin) {
			left = Math.min(anchorRect.left, Math.max(margin, window.innerWidth - menuRect.width - margin));
		}
		if (left + menuRect.width > window.innerWidth - margin) {
			left = Math.max(margin, window.innerWidth - menuRect.width - margin);
		}
		top = anchorRect.bottom + 4;
		if (top + menuRect.height > window.innerHeight - margin) {
			top = Math.max(margin, anchorRect.top - menuRect.height - 4);
		}
	} else {
		left = anchor.x;
		if (left + menuRect.width > window.innerWidth - margin) {
			left = Math.max(margin, anchor.x - menuRect.width);
		}
		if (left < margin) {
			left = margin;
		}
		top = anchor.y;
		if (top + menuRect.height > window.innerHeight - margin) {
			top = Math.max(margin, anchor.y - menuRect.height);
		}
		if (top < margin) {
			top = margin;
		}
	}
	menu.style.left = `${Math.round(left)}px`;
	menu.style.top = `${Math.round(top)}px`;

	openPopover = menu;
	openPopoverOwner = anchor instanceof HTMLElement ? anchor : anchor.owner;
	menu.querySelector<HTMLButtonElement>('.popover-item:not(:disabled)')?.focus();
}

function sortShortLabel(option: NoteSortOption): string {
	const arrow = option.direction === 'asc' ? '↑' : '↓';
	const name = option.by === 'created'
		? labels.sortByCreated
		: option.by === 'modified'
			? labels.sortByModified
			: labels.sortByName;
	return `${name} ${arrow}`;
}

function setSortMode(by: NoteSortBy): void {
	const next: NoteSortOption = sort.by === by
		? { by, direction: sort.direction === 'asc' ? 'desc' : 'asc' }
		: { by, direction: by === 'name' ? 'asc' : 'desc' };
	sort = next;
	persist();
	vscode.postMessage({ type: 'setSort', sort: next });
}

function setSortDirection(direction: 'asc' | 'desc'): void {
	if (sort.direction === direction) {
		return;
	}
	sort = { by: sort.by, direction };
	persist();
	vscode.postMessage({ type: 'setSort', sort });
}

function openSortMenu(anchor: HTMLElement): void {
	showPopover(anchor, [
		{ type: 'item', label: labels.sortByName, checked: sort.by === 'name', onSelect: () => setSortMode('name') },
		{ type: 'item', label: labels.sortByCreated, checked: sort.by === 'created', onSelect: () => setSortMode('created') },
		{ type: 'item', label: labels.sortByModified, checked: sort.by === 'modified', onSelect: () => setSortMode('modified') },
		{ type: 'divider' },
		{ type: 'item', label: labels.sortAsc, checked: sort.direction === 'asc', onSelect: () => setSortDirection('asc') },
		{ type: 'item', label: labels.sortDesc, checked: sort.direction === 'desc', onSelect: () => setSortDirection('desc') }
	], labels.sortLabel);
}

function openRowMoreMenu(anchor: PopoverAnchor, id: string): void {
	const targets = resolveActionTargets(id);
	const item = noteById.get(id);
	const isText = item?.format === 'text';
	const allPinned = targets.length > 0 && targets.every(targetId => noteById.get(targetId)?.pinned);
	const countSuffix = targets.length > 1 ? ` (${targets.length})` : '';
	const items: PopoverItem[] = [
		{
			type: 'item',
			label: labels.reloadNote,
			icon: 'reload',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'reloadNote', root, id });
				}
			}
		},
		{ type: 'divider' },
		{ type: 'item', label: labels.addSubNote, icon: 'plus', onSelect: () => begin('newChildNote', id, undefined, 'markdown') },
		{ type: 'item', label: labels.addSubTextNote, icon: 'textNote', onSelect: () => begin('newChildNote', id, undefined, 'text') },
		{
			type: 'item',
			label: (allPinned ? labels.unpinFavorite : labels.pinFavorite) + countSuffix,
			icon: allPinned ? 'starFilled' : 'star',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'pin', root, ids: targets, pinned: !allPinned });
				}
			}
		},
		{ type: 'item', label: labels.rename, icon: 'rename', shortcut: 'F2', onSelect: () => begin('rename', id) },
		{
			type: 'item',
			label: isText ? labels.convertToMarkdown : labels.convertToText,
			icon: isText ? 'note' : 'textNote',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'convertFormat', root, id, format: isText ? 'markdown' : 'text' });
				}
			}
		},
		{ type: 'divider' },
		{
			type: 'item',
			label: labels.duplicate + countSuffix,
			icon: 'copy',
			shortcut: 'Ctrl+D',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'duplicate', root, ids: targets });
				}
			}
		},
		{
			type: 'item',
			label: labels.copy + countSuffix,
			icon: 'copy',
			shortcut: 'Ctrl+C',
			onSelect: () => setClipboard('copy', targets)
		},
		{
			type: 'item',
			label: labels.cut + countSuffix,
			icon: 'cut',
			shortcut: 'Ctrl+X',
			onSelect: () => setClipboard('cut', targets)
		}
	];

	if (clipboard && clipboard.ids.length > 0) {
		items.push({
			type: 'item',
			label: labels.paste,
			icon: 'paste',
			shortcut: 'Ctrl+V',
			onSelect: () => performPaste(id, false)
		});
		if (clipboard.mode === 'cut' && canMoveAny(clipboard.ids, null)) {
			items.push({
				type: 'item',
				label: labels.pasteToRoot,
				icon: 'paste',
				shortcut: 'Ctrl+Shift+V',
				onSelect: () => performPaste(id, true)
			});
		}
	}

	items.push(
		{ type: 'divider' },
		{
			type: 'item',
			label: labels.copyNoteLink,
			icon: 'link',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'copyLink', root, id });
				}
			}
		},
		{
			type: 'item',
			label: isText ? labels.copyText : labels.copyMarkdown,
			icon: isText ? 'textNote' : 'note',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'copyMarkdown', root, id });
				}
			}
		},
		{ type: 'divider' },
		{
			type: 'item',
			label: labels.deleteNote + countSuffix,
			icon: 'trash',
			shortcut: 'Del',
			danger: true,
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'delete', root, ids: targets });
				}
			}
		}
	);

	showPopover(anchor, items, labels.moreActions);
}

function openRootContextMenu(anchor: PopoverAnchor): void {
	const items: PopoverItem[] = [
		{ type: 'item', label: labels.newNote, icon: 'newNote', onSelect: () => begin('newNote', '', undefined, 'markdown') },
		{ type: 'item', label: labels.newTextNote, icon: 'textNote', onSelect: () => begin('newNote', '', undefined, 'text') },
		{ type: 'divider' },
		{
			type: 'item',
			label: labels.reloadAll,
			icon: 'reload',
			onSelect: () => {
				if (root) {
					vscode.postMessage({ type: 'reloadAll', root });
				}
			}
		},
		{ type: 'item', label: labels.converter, icon: 'converter', onSelect: () => vscode.postMessage({ type: 'openConverter' }) }
	];
	if (clipboard && clipboard.ids.length > 0) {
		const canPasteRoot = clipboard.mode === 'copy' || canMoveAny(clipboard.ids, null);
		if (canPasteRoot) {
			items.push(
				{ type: 'divider' },
				{
					type: 'item',
					label: clipboard.mode === 'cut' ? labels.pasteToRoot : labels.paste,
					icon: 'paste',
					shortcut: clipboard.mode === 'cut' ? 'Ctrl+Shift+V' : 'Ctrl+V',
					onSelect: () => performPaste(undefined, true)
				}
			);
		}
	}
	showPopover(anchor, items, labels.moreActions);
}

function setClipboard(mode: 'copy' | 'cut', ids: readonly string[]): void {
	const valid = ids.filter(id => noteById.has(id));
	if (!valid.length) {
		return;
	}
	clipboard = { mode, ids: [...valid] };
	render(true);
}

function performPaste(targetId: string | undefined, toRoot: boolean): void {
	if (!root || !clipboard || !clipboard.ids.length) {
		return;
	}
	const validIds = clipboard.ids.filter(id => noteById.has(id));
	if (!validIds.length) {
		clipboard = undefined;
		render(true);
		return;
	}

	if (clipboard.mode === 'copy') {
		if (toRoot) {
			vscode.postMessage({ type: 'duplicate', root, ids: validIds, targetParent: null });
		} else if (targetId && noteById.has(targetId) && !validIds.includes(targetId)) {
			expanded.add(targetId);
			persist();
			vscode.postMessage({ type: 'duplicate', root, ids: validIds, targetParent: targetId });
		} else {
			// Pasting right onto one of the copied notes duplicates them beside themselves.
			vscode.postMessage({ type: 'duplicate', root, ids: validIds });
		}
		return;
	}

	const destination = toRoot ? null : (targetId && noteById.has(targetId) ? targetId : null);
	if (canMoveAny(validIds, destination)) {
		moveNotes(validIds, destination);
		clipboard = undefined;
	}
}

function submitEdit(edit: NameEdit, input: HTMLInputElement): void {
	if (editing !== edit || !root || edit.busy || edit.cancelled) {
		return;
	}
	const trimmed = input.value.trim();
	const submitFormat = detectInputFormat(trimmed, edit.format);
	if (!trimmed || (edit.action === 'rename' && trimmed === edit.originalName && submitFormat === edit.originalFormat)) {
		edit.cancelled = true;
		editing = undefined;
		render(false);
		return;
	}
	edit.busy = true;
	input.readOnly = true;
	vscode.postMessage({ type: 'submit', root, action: edit.action, id: edit.id, name: trimmed, format: submitFormat });
}

function editRow(edit: NameEdit, level: number): HTMLElement {
	const form = document.createElement('form');
	form.className = 'row editing';
	form.style.paddingInlineStart = `${(level - 1) * 14 + 8}px`;

	const docIconWrap = document.createElement('span');
	docIconWrap.className = 'edit-icon';
	docIconWrap.append(icon(edit.format === 'text' ? 'textNote' : 'note'));

	const input = document.createElement('input');
	input.type = 'text';
	input.value = edit.name;
	input.readOnly = !!edit.busy;
	input.setAttribute('aria-label', `${labels[edit.action] ?? labels.newNote} · ${labels.name}`);
	input.setAttribute('aria-invalid', String(!!edit.error));

	let formatToggle: HTMLButtonElement | undefined;
	const syncFormatUi = () => {
		docIconWrap.replaceChildren(icon(edit.format === 'text' ? 'textNote' : 'note'));
		if (formatToggle) {
			formatToggle.textContent = edit.format === 'text' ? 'TXT' : 'MD';
			formatToggle.classList.toggle('is-text', edit.format === 'text');
			const tip = edit.format === 'text' ? labels.formatText : labels.formatMarkdown;
			formatToggle.title = tip;
			formatToggle.setAttribute('aria-label', tip);
		}
	};

	input.addEventListener('input', () => {
		edit.name = input.value;
		const detected = detectInputFormat(input.value, edit.format);
		if (detected !== edit.format) {
			edit.format = detected;
			syncFormatUi();
		}
		if (edit.error) {
			edit.error = undefined;
			input.setAttribute('aria-invalid', 'false');
			app.querySelector('.edit-error')?.remove();
		}
	});

	input.addEventListener('keydown', event => {
		if (event.key === 'Escape' && !edit.busy) {
			event.preventDefault();
			event.stopPropagation();
			edit.cancelled = true;
			editing = undefined;
			render(true);
		}
	});

	input.addEventListener('blur', () => {
		if (rendering || edit.cancelled || edit.busy || editing !== edit) {
			return;
		}
		submitEdit(edit, input);
	});

	form.addEventListener('submit', event => {
		event.preventDefault();
		submitEdit(edit, input);
	});

	form.append(icon('spacer'), docIconWrap, input);

	formatToggle = document.createElement('button');
	formatToggle.type = 'button';
	formatToggle.className = 'format-toggle';
	formatToggle.tabIndex = -1;
	formatToggle.addEventListener('mousedown', event => {
		// Keep focus in the filename input so clicking the format pill doesn't trigger blur-submit.
		event.preventDefault();
	});
	formatToggle.addEventListener('click', event => {
		event.preventDefault();
		event.stopPropagation();
		if (edit.busy) {
			return;
		}
		edit.format = edit.format === 'text' ? 'markdown' : 'text';
		if (edit.action !== 'rename' || /(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i.test(input.value)) {
			edit.name = swapInputExtension(input.value, edit.format);
			input.value = edit.name;
		}
		syncFormatUi();
		input.focus();
		const dot = input.value.lastIndexOf('.');
		if (dot > 0 && (edit.action !== 'rename' || /(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i.test(input.value))) {
			input.setSelectionRange(0, dot);
		} else {
			input.select();
		}
	});
	syncFormatUi();
	form.append(formatToggle);

	return form;
}

function makeActionBtn(kind: IconKind, action: string, titleText: string, extraClass?: string): HTMLButtonElement {
	const btn = document.createElement('button');
	btn.type = 'button';
	btn.className = extraClass ? `row-action ${extraClass}` : 'row-action';
	btn.dataset.rowAction = action;
	btn.title = titleText;
	btn.setAttribute('aria-label', titleText);
	btn.tabIndex = -1;
	btn.append(icon(kind));
	return btn;
}

function isCut(id: string): boolean {
	return clipboard?.mode === 'cut' && clipboard.ids.includes(id);
}

function favoriteRow(item: FavoriteItem): HTMLElement {
	const row = document.createElement('div');
	row.className = 'row favorite-row';
	row.dataset.id = item.id;
	row.dataset.section = 'favorites';
	row.setAttribute('role', 'treeitem');
	row.setAttribute('aria-level', '1');
	const isSelected = selectedIds.has(item.id);
	row.setAttribute('aria-selected', String(isSelected));
	row.classList.toggle('selected', isSelected);
	row.classList.toggle('active', item.id === activeNoteId);
	row.classList.toggle('cut', isCut(item.id));
	row.tabIndex = -1;
	row.title = item.breadcrumb ? `${item.breadcrumb} / ${item.name}` : item.name;
	row.setAttribute('data-vscode-context', JSON.stringify({
		webviewSection: 'note-pinned',
		entryId: item.id,
		noteFormat: item.format,
		preventDefaultContextMenuItems: true
	}));

	const label = document.createElement('span');
	label.className = 'name';
	label.textContent = item.name;

	const actions = document.createElement('span');
	actions.className = 'row-actions';
	actions.append(
		makeActionBtn('starFilled', 'unpin', labels.unpinFavorite, 'pinned'),
		makeActionBtn('more', 'more', labels.moreActions)
	);

	row.append(icon(item.format === 'text' ? 'textNote' : 'note'), label);
	if (item.format === 'text') {
		const badge = document.createElement('span');
		badge.className = 'format-badge';
		badge.textContent = 'TXT';
		badge.title = labels.formatText;
		row.append(badge);
	}
	row.append(actions);
	return row;
}

function noteRow(item: NoteItem, level: number, forceExpanded: boolean): HTMLElement {
	const row = document.createElement('div');
	row.className = 'row note-row';
	row.dataset.id = item.id;
	row.dataset.section = 'notes';
	row.setAttribute('role', 'treeitem');
	row.setAttribute('aria-level', String(level));
	const isSelected = selectedIds.has(item.id);
	row.setAttribute('aria-selected', String(isSelected));
	if (item.hasChildren) {
		row.setAttribute('aria-expanded', String(forceExpanded || expanded.has(item.id)));
	}
	row.tabIndex = item.id === selected ? 0 : -1;
	row.draggable = true;
	row.classList.toggle('selected', isSelected);
	row.classList.toggle('active', item.id === activeNoteId);
	row.classList.toggle('cut', isCut(item.id));
	row.style.paddingInlineStart = `${(level - 1) * 14 + 6}px`;
	row.title = item.name;
	row.setAttribute('data-vscode-context', JSON.stringify({
		webviewSection: item.pinned ? 'note-pinned' : 'note',
		entryId: item.id,
		noteFormat: item.format,
		preventDefaultContextMenuItems: true
	}));

	const chevronBtn = document.createElement('span');
	chevronBtn.className = item.hasChildren ? 'chevron-hit has-children' : 'chevron-hit';
	chevronBtn.append(icon(item.hasChildren ? (forceExpanded || expanded.has(item.id) ? 'open' : 'closed') : 'spacer'));

	const docIcon = icon(item.format === 'text' ? 'textNote' : 'note');

	const label = document.createElement('span');
	label.className = 'name';
	label.textContent = item.name;

	const actions = document.createElement('span');
	actions.className = 'row-actions';
	actions.append(
		makeActionBtn(item.pinned ? 'starFilled' : 'star', item.pinned ? 'unpin' : 'pin', item.pinned ? labels.unpinFavorite : labels.pinFavorite, item.pinned ? 'pinned' : undefined),
		makeActionBtn('more', 'more', labels.moreActions)
	);

	row.append(chevronBtn, docIcon, label);
	if (item.format === 'text') {
		const badge = document.createElement('span');
		badge.className = 'format-badge';
		badge.textContent = 'TXT';
		badge.title = labels.formatText;
		row.append(badge);
	}
	row.append(actions);
	return row;
}

function filterTree(items: readonly NoteItem[], query: string): NoteItem[] {
	const lowered = query.toLowerCase();
	const filtered: NoteItem[] = [];
	for (const item of items) {
		const matchedChildren = filterTree(item.children, query);
		if (item.name.toLowerCase().includes(lowered) || matchedChildren.length > 0) {
			filtered.push({
				...item,
				hasChildren: matchedChildren.length > 0,
				children: matchedChildren
			});
		}
	}
	return filtered;
}

function applyFavoritesHeight(section: HTMLElement, container: HTMLElement): void {
	if (favoritesHeight !== undefined) {
		const max = Math.max(60, container.clientHeight - 100);
		const clamped = Math.min(Math.max(48, favoritesHeight), max);
		section.style.height = `${clamped}px`;
		section.style.flex = '0 0 auto';
	} else {
		section.style.height = '';
		section.style.flex = '';
	}
}

function attachSplitter(splitter: HTMLElement, favSection: HTMLElement, sectionsEl: HTMLElement): void {
	let startY = 0;
	let startHeight = 0;
	let activePointer: number | undefined;

	const clamp = (height: number) => {
		const max = Math.max(64, sectionsEl.clientHeight - 96);
		return Math.round(Math.min(Math.max(48, height), max));
	};

	splitter.addEventListener('pointerdown', event => {
		if (event.button !== 0) {
			return;
		}
		event.preventDefault();
		activePointer = event.pointerId;
		startY = event.clientY;
		startHeight = favSection.getBoundingClientRect().height;
		splitter.classList.add('dragging');
		splitter.setPointerCapture(event.pointerId);
	});

	splitter.addEventListener('pointermove', event => {
		if (activePointer !== event.pointerId) {
			return;
		}
		const next = clamp(startHeight + (event.clientY - startY));
		favoritesHeight = next;
		favSection.style.height = `${next}px`;
		favSection.style.flex = '0 0 auto';
	});

	const finish = (event: PointerEvent) => {
		if (activePointer !== event.pointerId) {
			return;
		}
		activePointer = undefined;
		splitter.classList.remove('dragging');
		if (splitter.hasPointerCapture(event.pointerId)) {
			splitter.releasePointerCapture(event.pointerId);
		}
		persist();
	};

	splitter.addEventListener('pointerup', finish);
	splitter.addEventListener('pointercancel', finish);

	splitter.addEventListener('dblclick', () => {
		favoritesHeight = undefined;
		favSection.style.height = '';
		favSection.style.flex = '';
		persist();
	});

	splitter.addEventListener('keydown', event => {
		if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
			return;
		}
		event.preventDefault();
		const current = favSection.getBoundingClientRect().height;
		const delta = event.key === 'ArrowDown' ? 16 : -16;
		favoritesHeight = clamp(current + delta);
		favSection.style.height = `${favoritesHeight}px`;
		favSection.style.flex = '0 0 auto';
		persist();
	});
}

function render(focus = false, editFocus = false): void {
	closePopover();
	const previousInput = app.querySelector<HTMLInputElement>('.editing input');
	const cursor = previousInput && { start: previousInput.selectionStart, end: previousInput.selectionEnd };
	const searchInputPrev = app.querySelector<HTMLInputElement>('.search-input');
	const searchFocused = document.activeElement === searchInputPrev;
	const searchCursor = searchInputPrev && { start: searchInputPrev.selectionStart, end: searchInputPrev.selectionEnd };

	rendering = true;
	try {
		app.replaceChildren();
		if (!root) {
			const emptyWrap = document.createElement('div');
			emptyWrap.className = 'onboarding';
			const intro = document.createElement('p');
			intro.textContent = labels.chooseMessage;
			const choose = document.createElement('button');
			choose.type = 'button';
			choose.className = 'primary-btn';
			choose.textContent = labels.choose;
			choose.addEventListener('click', () => vscode.postMessage({ type: 'chooseFolder' }));
			emptyWrap.append(intro, choose);
			app.append(emptyWrap);
			return;
		}

		const shell = document.createElement('div');
		shell.className = 'sidebar-shell';

		// Top bar: Notion-style search box + primary actions (New Note, Template Converter)
		const top = document.createElement('div');
		top.className = 'sidebar-top';

		const searchBox = document.createElement('div');
		searchBox.className = 'search-box';
		const searchInput = document.createElement('input');
		searchInput.type = 'text';
		searchInput.className = 'search-input';
		searchInput.placeholder = labels.searchPlaceholder;
		searchInput.value = searchQuery;
		searchInput.setAttribute('aria-label', labels.searchPlaceholder);
		searchInput.addEventListener('input', () => {
			searchQuery = searchInput.value;
			render(false);
		});
		searchInput.addEventListener('keydown', event => {
			if (event.key === 'Escape') {
				event.preventDefault();
				if (searchQuery) {
					searchQuery = '';
					render(false);
					app.querySelector<HTMLInputElement>('.search-input')?.focus();
				} else {
					const first = visibleRows()[0];
					if (first?.dataset.id) {
						selectSingle(first.dataset.id, true, first.dataset.section as 'favorites' | 'notes');
					}
				}
			} else if (event.key === 'ArrowDown') {
				event.preventDefault();
				const first = visibleRows()[0];
				if (first?.dataset.id) {
					selectSingle(first.dataset.id, true, first.dataset.section as 'favorites' | 'notes');
				}
			} else if (event.key === 'Enter') {
				event.preventDefault();
				const first = visibleRows()[0];
				if (first?.dataset.id && root) {
					selectSingle(first.dataset.id, false, first.dataset.section as 'favorites' | 'notes');
					vscode.postMessage({ type: 'open', root, id: first.dataset.id });
				}
			}
		});

		searchBox.append(icon('search'), searchInput);
		if (searchQuery) {
			const clearBtn = document.createElement('button');
			clearBtn.type = 'button';
			clearBtn.className = 'search-clear';
			clearBtn.title = labels.clearSearch;
			clearBtn.setAttribute('aria-label', labels.clearSearch);
			clearBtn.append(icon('clear'));
			clearBtn.addEventListener('click', () => {
				searchQuery = '';
				render(false);
				app.querySelector<HTMLInputElement>('.search-input')?.focus();
			});
			searchBox.append(clearBtn);
		} else {
			const badge = document.createElement('kbd');
			badge.className = 'kbd-hint';
			badge.textContent = 'Ctrl+F';
			searchBox.append(badge);
		}

		const actions = document.createElement('div');
		actions.className = 'quick-actions';

		const newNoteRow = document.createElement('div');
		newNoteRow.className = 'quick-btn-group';

		const newNoteBtn = document.createElement('button');
		newNoteBtn.type = 'button';
		newNoteBtn.className = 'quick-btn';
		newNoteBtn.append(icon('newNote'), Object.assign(document.createElement('span'), { textContent: labels.newNote }));
		newNoteBtn.addEventListener('click', () => begin('newNote', '', undefined, 'markdown'));

		const newTextNoteBtn = document.createElement('button');
		newTextNoteBtn.type = 'button';
		newTextNoteBtn.className = 'quick-format-btn';
		newTextNoteBtn.title = labels.newTextNote;
		newTextNoteBtn.setAttribute('aria-label', labels.newTextNote);
		newTextNoteBtn.textContent = 'TXT';
		newTextNoteBtn.addEventListener('click', () => begin('newNote', '', undefined, 'text'));

		newNoteRow.append(newNoteBtn, newTextNoteBtn);

		const converterBtn = document.createElement('button');
		converterBtn.type = 'button';
		converterBtn.className = 'quick-btn';
		converterBtn.append(icon('converter'), Object.assign(document.createElement('span'), { textContent: labels.converter }));
		converterBtn.addEventListener('click', () => vscode.postMessage({ type: 'openConverter' }));

		actions.append(newNoteRow, converterBtn);
		top.append(searchBox, actions);
		shell.append(top);

		// Resizable sections container: Favorites + Basic Notes
		const sections = document.createElement('div');
		sections.className = 'sections';

		const query = searchQuery.trim();
		const filteredFavorites = query
			? favorites.filter(item => item.name.toLowerCase().includes(query.toLowerCase()))
			: favorites;
		const filteredNotes = query ? filterTree(notes, query) : notes;

		// Favorites section
		const favSection = document.createElement('section');
		favSection.className = 'section favorites-section';
		favSection.classList.toggle('is-empty', filteredFavorites.length === 0);
		favSection.setAttribute('aria-label', labels.favoritesSection);

		const favHeader = document.createElement('div');
		favHeader.className = 'section-header';
		const favTitle = document.createElement('span');
		favTitle.className = 'section-title';
		favTitle.textContent = labels.favoritesSection;
		favHeader.append(favTitle);

		const favBody = document.createElement('div');
		favBody.className = 'section-body';
		favBody.setAttribute('role', 'tree');
		favBody.setAttribute('aria-multiselectable', 'true');
		favBody.setAttribute('aria-label', labels.favoritesSection);

		if (filteredFavorites.length > 0) {
			for (const fav of filteredFavorites) {
				favBody.append(favoriteRow(fav));
			}
		} else {
			const hint = document.createElement('p');
			hint.className = 'section-empty';
			hint.textContent = query ? labels.emptySearch : labels.emptyFavorites;
			favBody.append(hint);
		}
		favSection.append(favHeader, favBody);

		// Draggable splitter between Favorites & Basic Notes
		const splitter = document.createElement('div');
		splitter.className = 'splitter';
		splitter.setAttribute('role', 'separator');
		splitter.setAttribute('aria-orientation', 'horizontal');
		splitter.setAttribute('aria-label', labels.resizeSections);
		splitter.tabIndex = 0;

		// Basic Notes section
		const notesSection = document.createElement('section');
		notesSection.className = 'section notes-section';
		notesSection.setAttribute('aria-label', labels.notesSection);

		const notesHeader = document.createElement('div');
		notesHeader.className = 'section-header drop-root-zone';
		notesHeader.dataset.dropRoot = 'true';
		const notesTitle = document.createElement('span');
		notesTitle.className = 'section-title';
		notesTitle.textContent = labels.notesSection;

		const headerControls = document.createElement('div');
		headerControls.className = 'header-controls';

		const sortBtn = document.createElement('button');
		sortBtn.type = 'button';
		sortBtn.className = 'sort-trigger';
		sortBtn.title = `${labels.sortLabel}: ${sortShortLabel(sort)}`;
		sortBtn.setAttribute('aria-label', `${labels.sortLabel}: ${sortShortLabel(sort)}`);
		sortBtn.setAttribute('aria-haspopup', 'menu');
		sortBtn.append(icon('sort'), Object.assign(document.createElement('span'), { className: 'sort-text', textContent: sortShortLabel(sort) }));
		sortBtn.addEventListener('click', event => {
			event.stopPropagation();
			openSortMenu(sortBtn);
		});

		const addRootBtn = document.createElement('button');
		addRootBtn.type = 'button';
		addRootBtn.className = 'header-action';
		addRootBtn.title = labels.newNote;
		addRootBtn.setAttribute('aria-label', labels.newNote);
		addRootBtn.append(icon('plus'));
		addRootBtn.addEventListener('click', () => begin('newNote', ''));

		headerControls.append(sortBtn, addRootBtn);
		notesHeader.append(notesTitle, headerControls);

		// Multi-selection bulk toolbar (visible only when 2+ notes are selected)
		const selectionBar = document.createElement('div');
		selectionBar.className = 'selection-bar';
		selectionBar.hidden = getSelectedNoteIds().length <= 1;
		const selectionCount = document.createElement('span');
		selectionCount.className = 'selection-count';
		selectionCount.textContent = formatLabel(labels.selectedCount ?? '{0} selected', getSelectedNoteIds().length);
		const selectionActions = document.createElement('div');
		selectionActions.className = 'selection-actions';

		const bulkDupBtn = makeActionBtn('copy', 'bulk-duplicate', labels.duplicate);
		bulkDupBtn.addEventListener('click', event => {
			event.stopPropagation();
			const ids = getSelectedNoteIds();
			if (root && ids.length) {
				vscode.postMessage({ type: 'duplicate', root, ids });
			}
		});
		const bulkDelBtn = makeActionBtn('trash', 'bulk-delete', labels.deleteNote, 'danger');
		bulkDelBtn.addEventListener('click', event => {
			event.stopPropagation();
			const ids = getSelectedNoteIds();
			if (root && ids.length) {
				vscode.postMessage({ type: 'delete', root, ids });
			}
		});
		const bulkClearBtn = makeActionBtn('clear', 'bulk-clear', labels.clearSelection);
		bulkClearBtn.addEventListener('click', event => {
			event.stopPropagation();
			if (selected && noteById.has(selected)) {
				selectSingle(selected, true, activeSection);
			} else {
				selectedIds.clear();
				selected = '';
				applySelectionVisuals(false);
			}
		});
		selectionActions.append(bulkDupBtn, bulkDelBtn, bulkClearBtn);
		selectionBar.append(selectionCount, selectionActions);

		const notesBody = document.createElement('div');
		notesBody.className = 'section-body notes-tree drop-root-zone';
		notesBody.dataset.dropRoot = 'true';
		notesBody.setAttribute('role', 'tree');
		notesBody.setAttribute('aria-multiselectable', 'true');
		notesBody.setAttribute('aria-label', labels.notesSection);

		const addEdit = (edit: NameEdit, level: number) => {
			notesBody.append(editRow(edit, level));
			if (edit.error) {
				const message = document.createElement('p');
				message.className = 'edit-error';
				message.setAttribute('role', 'alert');
				message.textContent = edit.error;
				notesBody.append(message);
			}
		};

		const renderTreeItem = (item: NoteItem, level: number) => {
			if (editing?.action === 'rename' && editing.id === item.id) {
				addEdit(editing, level);
			} else {
				notesBody.append(noteRow(item, level, !!query));
			}
			const isOpen = !!query || expanded.has(item.id) || (editing?.action === 'newChildNote' && editing.id === item.id);
			if (isOpen) {
				for (const child of item.children) {
					renderTreeItem(child, level + 1);
				}
			}
			if (editing?.action === 'newChildNote' && editing.id === item.id) {
				addEdit(editing, level + 1);
			}
		};

		for (const item of filteredNotes) {
			renderTreeItem(item, 1);
		}

		if (editing && editing.action === 'newNote') {
			addEdit(editing, 1);
		}

		if (filteredNotes.length === 0 && !editing) {
			const empty = document.createElement('p');
			empty.className = 'section-empty';
			empty.setAttribute('role', 'status');
			empty.textContent = query ? labels.emptySearch : labels.empty;
			notesBody.append(empty);
		}

		if (error) {
			const errLine = document.createElement('p');
			errLine.className = 'status-error';
			errLine.setAttribute('role', 'alert');
			errLine.textContent = error;
			notesBody.append(errLine);
		}

		notesSection.append(notesHeader, selectionBar, notesBody);
		sections.append(favSection, splitter, notesSection);
		shell.append(sections);
		app.append(shell);

		applyFavoritesHeight(favSection, sections);
		attachSplitter(splitter, favSection, sections);
	} finally {
		rendering = false;
	}

	const input = app.querySelector<HTMLInputElement>('.editing input');
	if (input && editFocus) {
		const editError = app.querySelector<HTMLElement>('.edit-error');
		(editError ?? input).scrollIntoView({ block: 'nearest' });
		input.focus();
		if (cursor) {
			input.setSelectionRange(cursor.start, cursor.end);
		} else {
			const dot = input.value.lastIndexOf('.');
			if (dot > 0 && editing?.action !== 'rename') {
				input.setSelectionRange(0, dot);
			} else {
				input.select();
			}
		}
	} else if (searchFocused) {
		const nextSearch = app.querySelector<HTMLInputElement>('.search-input');
		if (nextSearch) {
			nextSearch.focus();
			if (searchCursor) {
				nextSearch.setSelectionRange(searchCursor.start, searchCursor.end);
			}
		}
	} else if (!editing) {
		for (const id of [...selectedIds]) {
			if (!noteById.has(id)) {
				selectedIds.delete(id);
			}
		}
		if (selected && !noteById.has(selected)) {
			selected = [...selectedIds][0] ?? '';
		}
		if (selected && rowFor(selected)) {
			if (!selectedIds.size) {
				selectedIds.add(selected);
			}
			applySelectionVisuals(focus, activeSection);
		} else {
			const first = visibleRows()[0];
			if (first?.dataset.id) {
				selectSingle(first.dataset.id, focus, first.dataset.section as 'favorites' | 'notes');
			} else {
				syncSelectionToHost();
			}
		}
	}
}

function toggle(id: string, open = !expanded.has(id)): void {
	const item = noteById.get(id);
	if (!item?.hasChildren || editing) {
		return;
	}
	if (open) {
		expanded.add(id);
	} else {
		expanded.delete(id);
	}
	persist();
	render(true);
}

function openNote(id: string, preserveFocus = false): void {
	if (root && id) {
		vscode.postMessage({ type: 'open', root, id, preserveFocus });
	}
}

function begin(action: InlineAction, id = selected, defaultName?: string, format: NoteFormat = 'markdown'): void {
	if (editing?.busy) {
		return;
	}
	closePopover();
	if (action === 'rename') {
		const item = id ? noteById.get(id) : undefined;
		if (!item) {
			return;
		}
		expandAncestors(item.id);
		editing = { action, id: item.id, name: item.name, originalName: item.name, format: item.format, originalFormat: item.format };
	} else if (action === 'newChildNote') {
		const parent = id ? noteById.get(id) : undefined;
		if (!parent) {
			begin('newNote', '', defaultName, format);
			return;
		}
		expanded.add(parent.id);
		expandAncestors(parent.id);
		const initial = defaultName || formatCurrentDefaultName(format, parent.id);
		const detected = detectInputFormat(initial, format);
		editing = { action, id: parent.id, name: initial, originalName: '', format: detected, originalFormat: detected };
	} else {
		const initial = defaultName || formatCurrentDefaultName(format, null);
		const detected = detectInputFormat(initial, format);
		editing = { action: 'newNote', id: '', name: initial, originalName: '', format: detected, originalFormat: detected };
	}
	searchQuery = '';
	error = '';
	persist();
	render(false, true);
}

function receive(message: TreeResponse): void {
	switch (message.type) {
		case 'root':
			if (root !== message.root) {
				expanded.clear();
				notes = [];
				favorites = [];
				noteById.clear();
				selectedIds.clear();
				selected = '';
				anchorId = '';
				activeNoteId = undefined;
				clipboard = undefined;
				editing = undefined;
				error = '';
				searchQuery = '';
			}
			root = message.root;
			if (message.sort) {
				sort = message.sort;
			}
			persist();
			render();
			reload();
			break;
		case 'tree':
			if (message.root === root && message.request === request) {
				notes = message.notes;
				favorites = message.favorites;
				sort = message.sort;
				noteById.clear();
				indexNotes(notes);
				const inputFocused = document.activeElement?.matches('.editing input') ?? false;
				render(
					focusAfterList || (document.activeElement?.matches('.row[role="treeitem"]') ?? false),
					editing !== undefined && (inputFocused || !app.querySelector('.editing'))
				);
				focusAfterList = false;
			}
			break;
		case 'begin':
			begin(message.action, message.id, message.defaultName, message.format ?? 'markdown');
			break;
		case 'invalidate':
			clearTimeout(invalidation);
			invalidation = setTimeout(reload, 100);
			break;
		case 'reveal': {
			if (message.previous && clipboard) {
				clipboard = {
					...clipboard,
					ids: clipboard.ids.map(item => item === message.previous ? message.id : item)
				};
			}
			if (message.previous && expanded.has(message.previous)) {
				expanded.delete(message.previous);
				expanded.add(message.id);
			}
			if (message.previous) {
				expandAncestors(message.previous);
			}
			editing = undefined;
			selectedIds.clear();
			const revealedIds = message.ids && message.ids.length ? message.ids : [message.id];
			for (const id of revealedIds) {
				selectedIds.add(id);
				expandAncestors(id);
			}
			selected = message.id;
			anchorId = message.id;
			activeSection = 'notes';
			error = '';
			focusAfterList = message.focus;
			persist();
			reload();
			break;
		}
		case 'activeNote':
			activeNoteId = message.id;
			for (const row of visibleRows()) {
				row.classList.toggle('active', row.dataset.id === activeNoteId);
			}
			break;
		case 'failed':
			if (editing && message.inline) {
				editing.busy = false;
				editing.error = message.message;
				render(false, true);
			} else {
				error = message.message;
				render(true);
			}
			break;
	}
}

function rowTarget(event: Event): HTMLElement | null {
	return event.target instanceof Element ? event.target.closest<HTMLElement>('.row[data-id]') : null;
}

document.addEventListener('click', event => {
	if (openPopover && event.target instanceof Node && !openPopover.contains(event.target) && !openPopoverOwner?.contains(event.target)) {
		closePopover();
	}
});

window.addEventListener('blur', () => closePopover());
window.addEventListener('focus', () => {
	if (editing && !editing.busy) {
		const input = app.querySelector<HTMLInputElement>('.editing input');
		if (input && document.activeElement !== input) {
			input.focus();
		}
	}
});
window.addEventListener('resize', () => closePopover());
document.addEventListener('scroll', () => closePopover(), true);

app.addEventListener('click', event => {
	if (editing) {
		return;
	}
	const actionBtn = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('[data-row-action]') : null;
	const row = rowTarget(event);
	const id = row?.dataset.id;
	if (!row || !id) {
		return;
	}
	const section = row.dataset.section as 'favorites' | 'notes' | undefined;
	if (actionBtn) {
		event.stopPropagation();
		const action = actionBtn.dataset.rowAction;
		if (action === 'pin' && root) {
			vscode.postMessage({ type: 'pin', root, ids: resolveActionTargets(id), pinned: true });
		} else if (action === 'unpin' && root) {
			vscode.postMessage({ type: 'pin', root, ids: resolveActionTargets(id), pinned: false });
		} else if (action === 'more') {
			if (!selectedIds.has(id)) {
				selectSingle(id, false, section);
			}
			openRowMoreMenu(actionBtn, id);
		}
		return;
	}
	if (event.target instanceof Element && event.target.closest('.chevron-hit.has-children')) {
		selectSingle(id, true, section);
		toggle(id);
		return;
	}
	const mod = event.ctrlKey || event.metaKey;
	if (event.shiftKey) {
		event.preventDefault();
		selectRange(id, true, section);
		return;
	}
	if (mod) {
		event.preventDefault();
		toggleSelection(id, true, section);
		return;
	}
	selectSingle(id, true, section);
	openNote(id, event.detail < 2);
});

app.addEventListener('dblclick', event => {
	if (editing || !root) {
		return;
	}
	const target = event.target instanceof Element ? event.target : null;
	if (!target) {
		return;
	}
	// Double-clicking empty space in the basic notes list creates a new root note.
	if (!target.closest('.notes-tree')) {
		return;
	}
	if (target.closest('.row, button, input, .popover-menu')) {
		return;
	}
	event.preventDefault();
	begin('newNote', '');
});

app.addEventListener('contextmenu', event => {
	if (isTextInputElement(event.target)) {
		return;
	}
	event.preventDefault();
	event.stopPropagation();
	closePopover();
	if (!root || editing) {
		return;
	}
	const row = rowTarget(event);
	if (row?.dataset.id) {
		const id = row.dataset.id;
		const section = row.dataset.section as 'favorites' | 'notes' | undefined;
		if (!selectedIds.has(id)) {
			selectSingle(id, false, section);
		} else {
			selected = id;
			applySelectionVisuals(false, section);
		}
		openRowMoreMenu({ x: event.clientX, y: event.clientY, owner: row }, id);
		return;
	}
	openRootContextMenu({ x: event.clientX, y: event.clientY });
});

function moveNotes(sourceIds: readonly string[], targetParentId: string | null): void {
	if (root && canMoveAny(sourceIds, targetParentId)) {
		if (targetParentId) {
			expanded.add(targetParentId);
			persist();
		}
		vscode.postMessage({ type: 'move', root, ids: [...sourceIds], targetParent: targetParentId });
	}
}

function isTextInputElement(target: EventTarget | null): boolean {
	if (!(target instanceof Element)) {
		return false;
	}
	return target.matches('input, textarea, select, [contenteditable="true"]');
}

window.addEventListener('keydown', event => {
	const mod = event.ctrlKey || event.metaKey;
	if (editing) {
		return;
	}
	if (openPopover && event.key === 'Escape') {
		event.preventDefault();
		closePopover(true);
		return;
	}
	if (mod && !event.altKey && (event.key.toLowerCase() === 'f' || event.key.toLowerCase() === 'k')) {
		event.preventDefault();
		const searchInput = app.querySelector<HTMLInputElement>('.search-input');
		searchInput?.focus();
		searchInput?.select();
		return;
	}
	if (isTextInputElement(document.activeElement) || isTextInputElement(event.target)) {
		return;
	}
	if (event.key === 'F5') {
		event.preventDefault();
		reload();
		return;
	}
	if (!mod && !event.altKey && !event.shiftKey && event.key === 'F2') {
		const targetId = rowTarget(event)?.dataset.id || selected || activeNoteId;
		if (targetId && noteById.has(targetId)) {
			event.preventDefault();
			event.stopPropagation();
			begin('rename', targetId);
		}
		return;
	}
	if ((mod || event.altKey) && event.key.toLowerCase() === 'n') {
		event.preventDefault();
		if (event.shiftKey && selected && noteById.has(selected)) {
			begin('newChildNote', selected);
		} else {
			begin('newNote', '');
		}
		return;
	}

	const keyLower = event.key.toLowerCase();
	const currentIds = getSelectedNoteIds();
	const row = rowTarget(event) ?? (selected ? rowFor(selected, activeSection) : undefined) ?? null;
	const id = row?.dataset.id || selected;

	// Global sidebar shortcuts synchronized with selected memos (Ctrl+A/C/X/V/D, Delete, Escape)
	if (mod && !event.altKey && keyLower === 'a') {
		event.preventDefault();
		selectAllVisible();
		return;
	}
	if (mod && !event.altKey && !event.shiftKey && keyLower === 'c') {
		if (currentIds.length) {
			event.preventDefault();
			setClipboard('copy', currentIds);
		}
		return;
	}
	if (mod && !event.altKey && !event.shiftKey && keyLower === 'x') {
		if (currentIds.length) {
			event.preventDefault();
			setClipboard('cut', currentIds);
		}
		return;
	}
	if (mod && !event.altKey && keyLower === 'v') {
		if (clipboard && clipboard.ids.length) {
			event.preventDefault();
			performPaste(id || undefined, event.shiftKey);
		}
		return;
	}
	if (mod && !event.altKey && !event.shiftKey && keyLower === 'd') {
		if (root && currentIds.length) {
			event.preventDefault();
			vscode.postMessage({ type: 'duplicate', root, ids: currentIds });
		}
		return;
	}
	if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) {
		if (root && currentIds.length) {
			event.preventDefault();
			vscode.postMessage({ type: 'delete', root, ids: currentIds });
		}
		return;
	}
	if (event.key === 'Escape') {
		if (clipboard) {
			event.preventDefault();
			clipboard = undefined;
			render(true);
		} else if (selectedIds.size > 1 && selected && noteById.has(selected)) {
			event.preventDefault();
			selectSingle(selected, true, activeSection);
		}
		return;
	}

	if (!row || !id) {
		return;
	}
	const item = noteById.get(id);
	const section = row.dataset.section as 'favorites' | 'notes' | undefined;
	const visible = visibleRows();
	const index = visible.indexOf(row);

	switch (event.key) {
		case 'ArrowDown':
		case 'ArrowUp':
		case 'Home':
		case 'End': {
			const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? visible.length - 1 : index + (event.key === 'ArrowDown' ? 1 : -1);
			const nextRow = visible[nextIndex];
			if (nextRow?.dataset.id) {
				const nextSection = nextRow.dataset.section as 'favorites' | 'notes' | undefined;
				if (event.shiftKey) {
					selectRange(nextRow.dataset.id, true, nextSection);
				} else {
					selectSingle(nextRow.dataset.id, true, nextSection);
				}
			}
			break;
		}
		case 'ArrowLeft':
			if (section === 'notes' && item) {
				if (item.hasChildren && expanded.has(item.id)) {
					toggle(item.id, false);
				} else if (item.parent) {
					selectSingle(item.parent, true, 'notes');
				}
			}
			break;
		case 'ArrowRight':
			if (section === 'notes' && item?.hasChildren) {
				if (!expanded.has(item.id)) {
					toggle(item.id, true);
				} else if (item.children[0]) {
					selectSingle(item.children[0].id, true, 'notes');
				}
			}
			break;
		case 'Enter':
			openNote(id);
			break;
		default:
			return;
	}
	event.preventDefault();
});

function clearDropTarget(): void {
	dropTarget?.classList.remove('drop');
	dropTarget = undefined;
}

app.addEventListener('dragstart', event => {
	const row = rowTarget(event);
	const id = row?.dataset.id;
	if (!id || !event.dataTransfer || editing || row.dataset.section !== 'notes') {
		event.preventDefault();
		return;
	}
	draggingIds = selectedIds.has(id) ? getSelectedNoteIds() : [id];
	event.dataTransfer.setData('application/vnd.vshoon.vsmm-note', JSON.stringify(draggingIds));
	event.dataTransfer.effectAllowed = 'move';
});

app.addEventListener('dragover', event => {
	if (!draggingIds.length) {
		return;
	}
	clearDropTarget();
	const row = rowTarget(event);
	if (row?.dataset.section === 'notes' && row.dataset.id && canMoveAny(draggingIds, row.dataset.id)) {
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'move';
		}
		row.classList.add('drop');
		dropTarget = row;
		return;
	}
	const rootZone = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop-root="true"]') : null;
	if (rootZone && canMoveAny(draggingIds, null)) {
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'move';
		}
		rootZone.classList.add('drop');
		dropTarget = rootZone;
	}
});

app.addEventListener('drop', event => {
	if (!draggingIds.length) {
		return;
	}
	const row = rowTarget(event);
	if (row?.dataset.section === 'notes' && row.dataset.id && canMoveAny(draggingIds, row.dataset.id)) {
		event.preventDefault();
		moveNotes(draggingIds, row.dataset.id);
	} else {
		const rootZone = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-drop-root="true"]') : null;
		if (rootZone && canMoveAny(draggingIds, null)) {
			event.preventDefault();
			moveNotes(draggingIds, null);
		}
	}
	draggingIds = [];
	clearDropTarget();
});

app.addEventListener('dragend', () => {
	draggingIds = [];
	clearDropTarget();
});

window.addEventListener('message', (event: MessageEvent<TreeResponse>) => {
	if (event.origin === window.origin && event.data) {
		receive(event.data);
	}
});

vscode.postMessage({ type: 'ready' });
