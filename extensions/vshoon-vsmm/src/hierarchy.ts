/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { noteFormat, noteName, type NoteFormat } from './page';
import type { FavoriteItem, NoteItem, NoteSortOption } from './protocol';

export const metaFileName = '.vsmm-meta.json';

export interface NoteFileTimestamps {
	readonly createdAt: number;
	readonly modifiedAt: number;
}

export const defaultSortOption: NoteSortOption = { by: 'name', direction: 'asc' };

const enum NameTokenKind {
	Digit = 0,
	Latin = 1,
	Hangul = 2,
	Other = 3
}

interface NameToken {
	readonly kind: NameTokenKind;
	readonly value: string;
}

function classifyChar(code: number): NameTokenKind {
	if (code >= 0x30 && code <= 0x39) {
		return NameTokenKind.Digit;
	}
	if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) {
		return NameTokenKind.Latin;
	}
	if ((code >= 0xAC00 && code <= 0xD7A3) || (code >= 0x1100 && code <= 0x11FF) || (code >= 0x3130 && code <= 0x318F)) {
		return NameTokenKind.Hangul;
	}
	return NameTokenKind.Other;
}

function tokenizeNoteName(input: string): NameToken[] {
	const tokens: NameToken[] = [];
	if (!input) {
		return tokens;
	}
	let start = 0;
	let currentKind = classifyChar(input.charCodeAt(0));
	for (let i = 1; i < input.length; i++) {
		const kind = classifyChar(input.charCodeAt(i));
		if (kind !== currentKind) {
			tokens.push({ kind: currentKind, value: input.slice(start, i) });
			start = i;
			currentKind = kind;
		}
	}
	tokens.push({ kind: currentKind, value: input.slice(start) });
	return tokens;
}

/**
 * Compares note names in deterministic order: numbers (natural numeric) -> English -> Korean -> symbols.
 */
export function compareNoteNames(a: string, b: string): number {
	if (a === b) {
		return 0;
	}
	const tokensA = tokenizeNoteName(a);
	const tokensB = tokenizeNoteName(b);
	const count = Math.min(tokensA.length, tokensB.length);
	for (let i = 0; i < count; i++) {
		const tokA = tokensA[i];
		const tokB = tokensB[i];
		if (tokA.kind !== tokB.kind) {
			return tokA.kind - tokB.kind;
		}
		let diff = 0;
		switch (tokA.kind) {
			case NameTokenKind.Digit: {
				const numA = BigInt(tokA.value);
				const numB = BigInt(tokB.value);
				diff = numA < numB ? -1 : numA > numB ? 1 : tokA.value.length - tokB.value.length;
				break;
			}
			case NameTokenKind.Latin: {
				const lowerA = tokA.value.toLowerCase();
				const lowerB = tokB.value.toLowerCase();
				diff = lowerA < lowerB ? -1 : lowerA > lowerB ? 1 : (tokA.value < tokB.value ? -1 : tokA.value > tokB.value ? 1 : 0);
				break;
			}
			case NameTokenKind.Hangul:
			case NameTokenKind.Other:
				diff = tokA.value.localeCompare(tokB.value, 'ko');
				break;
		}
		if (diff !== 0) {
			return diff;
		}
	}
	return tokensA.length - tokensB.length || a.localeCompare(b, 'ko');
}

export function normalizeSortOption(candidate: unknown): NoteSortOption {
	if (!candidate || typeof candidate !== 'object') {
		return defaultSortOption;
	}
	const record = candidate as Partial<NoteSortOption>;
	const by = record.by === 'name' || record.by === 'created' || record.by === 'modified' ? record.by : 'name';
	const direction = record.direction === 'asc' || record.direction === 'desc' ? record.direction : (by === 'name' ? 'asc' : 'desc');
	return { by, direction };
}

export interface NoteMetaEntry {
	uid: string;
	parent: string | null;
	order: number;
}

export interface NotesMeta {
	version: 1;
	notes: Record<string, NoteMetaEntry>;
	favorites: string[];
}

export function emptyMeta(): NotesMeta {
	return { version: 1, notes: {}, favorites: [] };
}

export function parseMeta(raw: string | undefined): NotesMeta {
	if (!raw) {
		return emptyMeta();
	}
	try {
		const parsed = JSON.parse(raw.replace(/^\ufeff/, '')) as Partial<NotesMeta> | null;
		if (!parsed || parsed.version !== 1 || !parsed.notes || typeof parsed.notes !== 'object') {
			return emptyMeta();
		}
		const notes: Record<string, NoteMetaEntry> = {};
		for (const [id, entry] of Object.entries(parsed.notes)) {
			if (!id || !entry || typeof entry !== 'object') {
				continue;
			}
			const uid = typeof entry.uid === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(entry.uid) ? entry.uid : '';
			if (!uid) {
				continue;
			}
			const parent = typeof entry.parent === 'string' && entry.parent && entry.parent !== id ? entry.parent : null;
			const order = typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : 0;
			notes[id] = { uid, parent, order };
		}
		const favorites = Array.isArray(parsed.favorites)
			? parsed.favorites.filter((id): id is string => typeof id === 'string' && !!id)
			: [];
		return { version: 1, notes, favorites };
	} catch {
		return emptyMeta();
	}
}

export function serializeMeta(meta: NotesMeta): string {
	return JSON.stringify(meta, undefined, '\t') + '\n';
}

export function displayName(id: string): string {
	const slash = id.lastIndexOf('/');
	const base = slash === -1 ? id : id.slice(slash + 1);
	return noteName(base);
}

/** Collects display names of notes directly under the given parent (optionally filtered by format). */
export function siblingNoteNames(
	meta: NotesMeta,
	parentId: string | null,
	format?: NoteFormat,
	excludeId?: string
): Set<string> {
	const normalizedParent = parentId && meta.notes[parentId] ? parentId : null;
	const names = new Set<string>();
	for (const [id, entry] of Object.entries(meta.notes)) {
		if (id === excludeId) {
			continue;
		}
		const entryParent = entry.parent && meta.notes[entry.parent] ? entry.parent : null;
		if (entryParent === normalizedParent && (!format || noteFormat(id) === format)) {
			names.add(displayName(id));
		}
	}
	return names;
}

/**
 * Checks whether another note under the same parent already uses the same display name and format.
 * Notes under different parents (different depths or sibling branches) may share the same name.
 */
export function hasSiblingWithName(
	meta: NotesMeta,
	parentId: string | null,
	name: string,
	format: NoteFormat,
	excludeId?: string
): boolean {
	const needle = name.trim().toLowerCase();
	for (const existing of siblingNoteNames(meta, parentId, format, excludeId)) {
		if (existing.toLowerCase() === needle) {
			return true;
		}
	}
	return false;
}

/** Reconciles stored metadata with discovered note files on disk without losing child notes. */
export function reconcileMeta(
	meta: NotesMeta,
	discoveredPaths: readonly string[],
	generateUid: () => string
): { meta: NotesMeta; changed: boolean } {
	const present = new Set(discoveredPaths);
	const oldNotes = meta.notes;
	const nextNotes: Record<string, NoteMetaEntry> = {};
	const usedUids = new Set<string>();
	let changed = false;

	const resolveSurvivingParent = (id: string): string | null => {
		const visited = new Set<string>([id]);
		let current = oldNotes[id]?.parent ?? null;
		while (current) {
			if (visited.has(current)) {
				return null;
			}
			visited.add(current);
			if (present.has(current)) {
				return current;
			}
			current = oldNotes[current]?.parent ?? null;
		}
		return null;
	};

	const sortedDiscovered = [...present].sort((a, b) => displayName(a).localeCompare(displayName(b), undefined, { numeric: true }) || a.localeCompare(b));
	let nextRootOrder = 0;
	for (const id of sortedDiscovered) {
		const existing = oldNotes[id];
		if (existing && existing.parent === null && existing.order >= nextRootOrder) {
			nextRootOrder = existing.order + 1;
		}
	}

	for (const id of sortedDiscovered) {
		const existing = oldNotes[id];
		if (existing) {
			const parent = resolveSurvivingParent(id);
			let uid = existing.uid;
			if (!uid || usedUids.has(uid)) {
				uid = uniqueUid(usedUids, generateUid);
				changed = true;
			}
			usedUids.add(uid);
			if (parent !== existing.parent) {
				changed = true;
			}
			nextNotes[id] = { uid, parent, order: existing.order };
		} else {
			const uid = uniqueUid(usedUids, generateUid);
			usedUids.add(uid);
			nextNotes[id] = { uid, parent: null, order: nextRootOrder++ };
			changed = true;
		}
	}

	if (Object.keys(oldNotes).length !== Object.keys(nextNotes).length) {
		changed = true;
	}

	// Break any accidental cycles in parent links.
	for (const id of Object.keys(nextNotes)) {
		const seen = new Set<string>([id]);
		let current = nextNotes[id].parent;
		while (current) {
			if (seen.has(current)) {
				nextNotes[id] = { ...nextNotes[id], parent: null };
				changed = true;
				break;
			}
			seen.add(current);
			current = nextNotes[current]?.parent ?? null;
		}
	}

	const seenFavorites = new Set<string>();
	const nextFavorites: string[] = [];
	for (const id of meta.favorites) {
		if (present.has(id) && !seenFavorites.has(id)) {
			seenFavorites.add(id);
			nextFavorites.push(id);
		}
	}
	if (nextFavorites.length !== meta.favorites.length || nextFavorites.some((id, index) => meta.favorites[index] !== id)) {
		changed = true;
	}

	return {
		meta: { version: 1, notes: nextNotes, favorites: nextFavorites },
		changed
	};
}

function uniqueUid(used: ReadonlySet<string>, generateUid: () => string): string {
	let candidate = generateUid();
	while (!candidate || used.has(candidate)) {
		candidate = generateUid();
	}
	return candidate;
}

export function buildNoteTree(
	meta: NotesMeta,
	timestamps?: ReadonlyMap<string, NoteFileTimestamps>,
	sort: NoteSortOption = defaultSortOption
): { notes: NoteItem[]; favorites: FavoriteItem[] } {
	const pinnedSet = new Set(meta.favorites);
	const childrenByParent = new Map<string | null, string[]>();
	for (const [id, entry] of Object.entries(meta.notes)) {
		const key = entry.parent && meta.notes[entry.parent] ? entry.parent : null;
		const bucket = childrenByParent.get(key);
		if (bucket) {
			bucket.push(id);
		} else {
			childrenByParent.set(key, [id]);
		}
	}

	const dir = sort.direction === 'desc' ? -1 : 1;
	const compareIds = (a: string, b: string) => {
		let primary = 0;
		if (sort.by === 'created') {
			const timeA = timestamps?.get(a)?.createdAt ?? 0;
			const timeB = timestamps?.get(b)?.createdAt ?? 0;
			primary = (timeA - timeB) * dir;
		} else if (sort.by === 'modified') {
			const timeA = timestamps?.get(a)?.modifiedAt ?? 0;
			const timeB = timestamps?.get(b)?.modifiedAt ?? 0;
			primary = (timeA - timeB) * dir;
		} else {
			primary = compareNoteNames(displayName(a), displayName(b)) * dir;
		}
		return primary || compareNoteNames(displayName(a), displayName(b)) || a.localeCompare(b);
	};

	const build = (parentId: string | null, ancestors: Set<string>): NoteItem[] => {
		const ids = [...(childrenByParent.get(parentId) ?? [])].sort(compareIds);
		return ids.map(id => {
			const entry = meta.notes[id];
			const ts = timestamps?.get(id);
			const nextAncestors = new Set(ancestors);
			nextAncestors.add(id);
			const children = ancestors.has(id) ? [] : build(id, nextAncestors);
			return {
				id,
				uid: entry.uid,
				name: displayName(id),
				format: noteFormat(id),
				parent: parentId,
				pinned: pinnedSet.has(id),
				hasChildren: children.length > 0,
				createdAt: ts?.createdAt ?? 0,
				modifiedAt: ts?.modifiedAt ?? 0,
				children
			};
		});
	};

	const notes = build(null, new Set());
	const favorites: FavoriteItem[] = [...meta.favorites]
		.filter(id => !!meta.notes[id])
		.sort(compareIds)
		.map(id => ({
			id,
			uid: meta.notes[id].uid,
			name: displayName(id),
			format: noteFormat(id),
			breadcrumb: noteBreadcrumb(meta, id)
		}));

	return { notes, favorites };
}

export function noteBreadcrumb(meta: NotesMeta, id: string): string {
	const parts: string[] = [];
	const seen = new Set<string>([id]);
	let current = meta.notes[id]?.parent ?? null;
	while (current && !seen.has(current) && meta.notes[current]) {
		seen.add(current);
		parts.unshift(displayName(current));
		current = meta.notes[current].parent;
	}
	return parts.join(' / ');
}

export function addNoteToMeta(meta: NotesMeta, id: string, parent: string | null, uid: string): NotesMeta {
	const validParent = parent && meta.notes[parent] ? parent : null;
	let maxOrder = -1;
	for (const entry of Object.values(meta.notes)) {
		if (entry.parent === validParent && entry.order > maxOrder) {
			maxOrder = entry.order;
		}
	}
	return {
		version: 1,
		notes: {
			...meta.notes,
			[id]: { uid, parent: validParent, order: maxOrder + 1 }
		},
		favorites: [...meta.favorites]
	};
}

export function isDescendant(meta: NotesMeta, candidateId: string, ancestorId: string): boolean {
	const seen = new Set<string>();
	let current: string | null = candidateId;
	while (current && !seen.has(current)) {
		if (current === ancestorId) {
			return true;
		}
		seen.add(current);
		current = meta.notes[current]?.parent ?? null;
	}
	return false;
}

export function canReparent(meta: NotesMeta, sourceId: string, targetParentId: string | null): boolean {
	const source = meta.notes[sourceId];
	if (!source) {
		return false;
	}
	if (targetParentId === null) {
		return source.parent !== null;
	}
	if (!meta.notes[targetParentId] || sourceId === targetParentId || source.parent === targetParentId) {
		return false;
	}
	return !isDescendant(meta, targetParentId, sourceId);
}

export function reparentNote(meta: NotesMeta, sourceId: string, targetParentId: string | null): NotesMeta {
	if (!canReparent(meta, sourceId, targetParentId)) {
		return meta;
	}
	let maxOrder = -1;
	for (const [id, entry] of Object.entries(meta.notes)) {
		if (id !== sourceId && entry.parent === targetParentId && entry.order > maxOrder) {
			maxOrder = entry.order;
		}
	}
	return {
		version: 1,
		notes: {
			...meta.notes,
			[sourceId]: {
				...meta.notes[sourceId],
				parent: targetParentId,
				order: maxOrder + 1
			}
		},
		favorites: [...meta.favorites]
	};
}

export function renameNoteInMeta(meta: NotesMeta, oldId: string, newId: string): NotesMeta {
	if (oldId === newId || !meta.notes[oldId]) {
		return meta;
	}
	const nextNotes: Record<string, NoteMetaEntry> = {};
	for (const [id, entry] of Object.entries(meta.notes)) {
		const targetId = id === oldId ? newId : id;
		const targetParent = entry.parent === oldId ? newId : entry.parent;
		nextNotes[targetId] = { ...entry, parent: targetParent };
	}
	const nextFavorites = meta.favorites.map(id => id === oldId ? newId : id);
	return { version: 1, notes: nextNotes, favorites: nextFavorites };
}

/** Collects the note and all of its descendants (children before parents for safe deletion). */
export function collectSubtreeIds(meta: NotesMeta, rootId: string): string[] {
	if (!meta.notes[rootId]) {
		return [];
	}
	const result: string[] = [];
	const seen = new Set<string>();
	const visit = (id: string) => {
		if (seen.has(id)) {
			return;
		}
		seen.add(id);
		for (const [childId, entry] of Object.entries(meta.notes)) {
			if (entry.parent === id) {
				visit(childId);
			}
		}
		result.push(id);
	};
	visit(rootId);
	return result;
}

export function removeNotesFromMeta(meta: NotesMeta, ids: readonly string[]): NotesMeta {
	const removed = new Set(ids);
	const nextNotes: Record<string, NoteMetaEntry> = {};
	for (const [id, entry] of Object.entries(meta.notes)) {
		if (!removed.has(id)) {
			nextNotes[id] = {
				...entry,
				parent: entry.parent && removed.has(entry.parent) ? null : entry.parent
			};
		}
	}
	return {
		version: 1,
		notes: nextNotes,
		favorites: meta.favorites.filter(id => !removed.has(id))
	};
}

export function setFavoriteInMeta(meta: NotesMeta, id: string, pinned: boolean): NotesMeta {
	if (!meta.notes[id]) {
		return meta;
	}
	const filtered = meta.favorites.filter(item => item !== id);
	if (pinned) {
		filtered.push(id);
	}
	return {
		version: 1,
		notes: { ...meta.notes },
		favorites: filtered
	};
}

export function findNoteByUid(meta: NotesMeta, uid: string): string | undefined {
	for (const [id, entry] of Object.entries(meta.notes)) {
		if (entry.uid === uid) {
			return id;
		}
	}
	return undefined;
}

/**
 * Filters a multi-selection down to unique, existing top-level note IDs by dropping any note
 * whose ancestor is also in the selection (prevents double move/delete/duplicate).
 */
export function topLevelSelectedIds(meta: NotesMeta, ids: readonly string[]): string[] {
	const unique: string[] = [];
	const selected = new Set<string>();
	for (const id of ids) {
		if (meta.notes[id] && !selected.has(id)) {
			selected.add(id);
			unique.push(id);
		}
	}
	return unique.filter(id => {
		const seen = new Set<string>([id]);
		let parent = meta.notes[id]?.parent ?? null;
		while (parent && !seen.has(parent)) {
			if (selected.has(parent)) {
				return false;
			}
			seen.add(parent);
			parent = meta.notes[parent]?.parent ?? null;
		}
		return true;
	});
}

/** Collects all unique subtree IDs for a multi-selection, children before parents. */
export function collectSubtreesIds(meta: NotesMeta, ids: readonly string[]): string[] {
	const roots = topLevelSelectedIds(meta, ids);
	const result: string[] = [];
	const seen = new Set<string>();
	for (const rootId of roots) {
		for (const id of collectSubtreeIds(meta, rootId)) {
			if (!seen.has(id)) {
				seen.add(id);
				result.push(id);
			}
		}
	}
	return result;
}

/** Picks a non-colliding copy name for duplicating a note. */
export function duplicateNoteName(baseName: string, existingNames: ReadonlySet<string>, copySuffix = '복사본'): string {
	const lowered = new Set([...existingNames].map(name => name.toLowerCase()));
	const trimmed = baseName.trim() || 'note';
	let candidate = `${trimmed} ${copySuffix}`.slice(0, 200).trim();
	let index = 2;
	while (lowered.has(candidate.toLowerCase())) {
		const suffix = ` ${copySuffix} ${index++}`;
		candidate = `${trimmed.slice(0, Math.max(1, 200 - suffix.length)).trim()}${suffix}`;
	}
	return candidate;
}
