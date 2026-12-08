/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	addNoteToMeta,
	buildNoteTree,
	canReparent,
	collectSubtreeIds,
	collectSubtreesIds,
	compareNoteNames,
	displayName,
	duplicateNoteName,
	emptyMeta,
	findNoteByUid,
	hasSiblingWithName,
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
	type NoteFileTimestamps
} from './hierarchy';

test('Hierarchical notes support nesting, reparenting, cycle checks, and favorites', () => {
	let seq = 0;
	const uid = () => `uid_${++seq}`;
	let meta = emptyMeta();
	meta = addNoteToMeta(meta, 'parent.vsmm', null, uid());
	meta = addNoteToMeta(meta, 'child.txt', 'parent.vsmm', uid());
	meta = addNoteToMeta(meta, 'grandchild.vsmm', 'child.txt', uid());
	meta = setFavoriteInMeta(meta, 'child.txt', true);

	assert.equal(canReparent(meta, 'parent.vsmm', 'grandchild.vsmm'), false);
	assert.equal(canReparent(meta, 'child.txt', 'child.txt'), false);
	assert.equal(canReparent(meta, 'grandchild.vsmm', null), true);

	const built = buildNoteTree(meta);
	assert.equal(built.notes.length, 1);
	assert.equal(built.notes[0].name, 'parent');
	assert.equal(built.notes[0].format, 'markdown');
	assert.equal(built.notes[0].children[0].name, 'child');
	assert.equal(built.notes[0].children[0].format, 'text');
	assert.equal(built.notes[0].children[0].pinned, true);
	assert.equal(built.notes[0].children[0].children[0].name, 'grandchild');
	assert.deepEqual(built.favorites, [{
		id: 'child.txt',
		uid: 'uid_2',
		name: 'child',
		format: 'text',
		breadcrumb: 'parent'
	}]);

	meta = reparentNote(meta, 'grandchild.vsmm', null);
	assert.equal(buildNoteTree(meta).notes.length, 2);
});

test('Renaming a parent note preserves uid, child links, and favorites', () => {
	let meta = emptyMeta();
	meta = addNoteToMeta(meta, 'old.vsmm', null, 'u_parent');
	meta = addNoteToMeta(meta, 'sub.vsmm', 'old.vsmm', 'u_child');
	meta = setFavoriteInMeta(meta, 'old.vsmm', true);

	const renamed = renameNoteInMeta(meta, 'old.vsmm', 'renamed.vsmm');
	assert.equal(findNoteByUid(renamed, 'u_parent'), 'renamed.vsmm');
	assert.equal(renamed.notes['sub.vsmm'].parent, 'renamed.vsmm');
	assert.deepEqual(renamed.favorites, ['renamed.vsmm']);

	const roundTrip = parseMeta(serializeMeta(renamed));
	assert.deepEqual(roundTrip, renamed);
});

test('Deleting a parent collects descendants and reconciliation promotes surviving orphans', () => {
	let meta = emptyMeta();
	meta = addNoteToMeta(meta, 'root.vsmm', null, 'u_root');
	meta = addNoteToMeta(meta, 'mid.vsmm', 'root.vsmm', 'u_mid');
	meta = addNoteToMeta(meta, 'leaf.vsmm', 'mid.vsmm', 'u_leaf');
	meta = setFavoriteInMeta(meta, 'leaf.vsmm', true);

	assert.deepEqual(collectSubtreeIds(meta, 'mid.vsmm'), ['leaf.vsmm', 'mid.vsmm']);

	const afterRemove = removeNotesFromMeta(meta, ['leaf.vsmm', 'mid.vsmm']);
	assert.deepEqual(Object.keys(afterRemove.notes), ['root.vsmm']);
	assert.deepEqual(afterRemove.favorites, []);

	// If mid.vsmm was deleted externally on disk while leaf.vsmm remains, leaf is promoted to root.vsmm.
	let generated = 0;
	const reconciled = reconcileMeta(meta, ['root.vsmm', 'leaf.vsmm', 'legacy/old.md'], () => `gen_${++generated}`);
	assert.equal(reconciled.changed, true);
	assert.equal(reconciled.meta.notes['leaf.vsmm'].parent, 'root.vsmm');
	assert.equal(reconciled.meta.notes['legacy/old.md'].parent, null);
	assert.deepEqual(reconciled.meta.favorites, ['leaf.vsmm']);
});

test('Note sorting orders names as numbers -> English -> Korean and supports created/modified dates', () => {
	const rawNames = ['다람쥐', 'beta', '10번', '2번', '_특수', 'Alpha', '가나다', '1번', '메모 가', '메모 10', '메모 A', '메모 2'];
	const sorted = [...rawNames].sort(compareNoteNames);
	assert.deepEqual(sorted, ['1번', '2번', '10번', 'Alpha', 'beta', '가나다', '다람쥐', '메모 2', '메모 10', '메모 A', '메모 가', '_특수']);

	let meta = emptyMeta();
	meta = addNoteToMeta(meta, '가.vsmm', null, 'u_ko');
	meta = addNoteToMeta(meta, 'B.vsmm', null, 'u_en');
	meta = addNoteToMeta(meta, '2.vsmm', null, 'u_num');
	meta = addNoteToMeta(meta, '10.vsmm', null, 'u_num10');

	const timestamps = new Map<string, NoteFileTimestamps>([
		['가.vsmm', { createdAt: 1000, modifiedAt: 4000 }],
		['B.vsmm', { createdAt: 3000, modifiedAt: 2000 }],
		['2.vsmm', { createdAt: 2000, modifiedAt: 1000 }],
		['10.vsmm', { createdAt: 4000, modifiedAt: 3000 }]
	]);

	assert.deepEqual(
		buildNoteTree(meta, timestamps, { by: 'name', direction: 'asc' }).notes.map(n => n.name),
		['2', '10', 'B', '가']
	);
	assert.deepEqual(
		buildNoteTree(meta, timestamps, { by: 'name', direction: 'desc' }).notes.map(n => n.name),
		['가', 'B', '10', '2']
	);
	assert.deepEqual(
		buildNoteTree(meta, timestamps, { by: 'created', direction: 'desc' }).notes.map(n => n.name),
		['10', 'B', '2', '가']
	);
	assert.deepEqual(
		buildNoteTree(meta, timestamps, { by: 'created', direction: 'asc' }).notes.map(n => n.name),
		['가', '2', 'B', '10']
	);
	assert.deepEqual(
		buildNoteTree(meta, timestamps, { by: 'modified', direction: 'desc' }).notes.map(n => n.name),
		['가', '10', 'B', '2']
	);
});

test('Multi-select helpers deduplicate nested selections and generate unique copy names', () => {
	let meta = emptyMeta();
	meta = addNoteToMeta(meta, 'a.vsmm', null, 'u_a');
	meta = addNoteToMeta(meta, 'a1.vsmm', 'a.vsmm', 'u_a1');
	meta = addNoteToMeta(meta, 'a2.vsmm', 'a1.vsmm', 'u_a2');
	meta = addNoteToMeta(meta, 'b.vsmm', null, 'u_b');

	assert.deepEqual(topLevelSelectedIds(meta, ['a.vsmm', 'a1.vsmm', 'a2.vsmm', 'b.vsmm', 'b.vsmm']), ['a.vsmm', 'b.vsmm']);
	assert.deepEqual(collectSubtreesIds(meta, ['a.vsmm', 'a2.vsmm', 'b.vsmm']), ['a2.vsmm', 'a1.vsmm', 'a.vsmm', 'b.vsmm']);

	const existing = new Set(['회의록', '회의록 복사본', '회의록 복사본 2']);
	assert.equal(duplicateNoteName('회의록', existing), '회의록 복사본 3');
});

test('Pre-rename reconciliation followed by renameNoteInMeta keeps children nested and preserves child parent on rename', () => {
	let meta = emptyMeta();
	meta = addNoteToMeta(meta, 'parent.vsmm', null, 'u_parent');
	meta = addNoteToMeta(meta, 'child.vsmm', 'parent.vsmm', 'u_child');
	meta = addNoteToMeta(meta, 'grandchild.vsmm', 'child.vsmm', 'u_grand');
	meta = setFavoriteInMeta(meta, 'child.vsmm', true);

	// Renaming a child note must keep it under its parent, not promote it to root.
	const preChild = reconcileMeta(meta, ['parent.vsmm', 'child.vsmm', 'grandchild.vsmm'], () => 'unused').meta;
	const afterChildRename = renameNoteInMeta(preChild, 'child.vsmm', 'child-renamed.vsmm');
	const postChild = reconcileMeta(afterChildRename, ['parent.vsmm', 'child-renamed.vsmm', 'grandchild.vsmm'], () => 'unused');
	assert.equal(postChild.changed, false);
	assert.equal(postChild.meta.notes['child-renamed.vsmm'].parent, 'parent.vsmm');
	assert.equal(postChild.meta.notes['child-renamed.vsmm'].uid, 'u_child');
	assert.equal(postChild.meta.notes['grandchild.vsmm'].parent, 'child-renamed.vsmm');
	assert.deepEqual(postChild.meta.favorites, ['child-renamed.vsmm']);

	// Converting a parent note from .vsmm to .txt keeps children nested under the converted note.
	const afterParentConvert = renameNoteInMeta(postChild.meta, 'parent.vsmm', 'parent.txt');
	const postParent = reconcileMeta(afterParentConvert, ['parent.txt', 'child-renamed.vsmm', 'grandchild.vsmm'], () => 'unused');
	assert.equal(postParent.changed, false);
	assert.equal(postParent.meta.notes['parent.txt'].uid, 'u_parent');
	assert.equal(postParent.meta.notes['child-renamed.vsmm'].parent, 'parent.txt');
	const tree = buildNoteTree(postParent.meta);
	assert.equal(tree.notes.length, 1);
	assert.equal(tree.notes[0].id, 'parent.txt');
	assert.equal(tree.notes[0].format, 'text');
	assert.equal(tree.notes[0].children[0].id, 'child-renamed.vsmm');
	assert.equal(tree.notes[0].children[0].children[0].id, 'grandchild.vsmm');
});

test('Notes at different depths or branches may share the same display name via unique file prefixes', () => {
	let meta = emptyMeta();
	meta = addNoteToMeta(meta, '회의록.vsmm', null, 'u_root_memo');
	meta = addNoteToMeta(meta, 'vsmm_11111111__프로젝트A.vsmm', null, 'u_proj_a');
	meta = addNoteToMeta(meta, 'vsmm_22222222__프로젝트B.vsmm', null, 'u_proj_b');
	meta = addNoteToMeta(meta, 'vsmm_33333333__회의록.vsmm', 'vsmm_11111111__프로젝트A.vsmm', 'u_a_memo');
	meta = addNoteToMeta(meta, 'vsmm_44444444__회의록.vsmm', 'vsmm_22222222__프로젝트B.vsmm', 'u_b_memo');
	meta = addNoteToMeta(meta, 'vsmm_55555555__회의록.txt', 'vsmm_11111111__프로젝트A.vsmm', 'u_a_txt');
	meta = setFavoriteInMeta(meta, 'vsmm_33333333__회의록.vsmm', true);

	assert.equal(displayName('vsmm_33333333__회의록.vsmm'), '회의록');
	assert.equal(displayName('legacy/vsmm_44444444__회의록.md'), '회의록');
	assert.equal(noteBreadcrumb(meta, 'vsmm_33333333__회의록.vsmm'), '프로젝트A');

	// Sibling collision is checked strictly within the same parent and format.
	assert.equal(hasSiblingWithName(meta, null, '회의록', 'markdown'), true);
	assert.equal(hasSiblingWithName(meta, null, '회의록', 'text'), false);
	assert.equal(hasSiblingWithName(meta, 'vsmm_11111111__프로젝트A.vsmm', '회의록', 'markdown'), true);
	assert.equal(hasSiblingWithName(meta, 'vsmm_11111111__프로젝트A.vsmm', '회의록', 'markdown', 'vsmm_33333333__회의록.vsmm'), false);
	assert.equal(hasSiblingWithName(meta, 'vsmm_22222222__프로젝트B.vsmm', '회의록', 'text'), false);
	assert.equal(hasSiblingWithName(meta, 'vsmm_33333333__회의록.vsmm', '회의록', 'markdown'), false);

	assert.deepEqual([...siblingNoteNames(meta, 'vsmm_11111111__프로젝트A.vsmm', 'markdown')], ['회의록']);

	const tree = buildNoteTree(meta);
	assert.deepEqual(tree.notes.map(n => n.name), ['프로젝트A', '프로젝트B', '회의록']);
	assert.deepEqual(tree.notes[0].children.map(c => ({ name: c.name, format: c.format })), [
		{ name: '회의록', format: 'markdown' },
		{ name: '회의록', format: 'text' }
	]);
	assert.deepEqual(tree.notes[1].children.map(c => c.name), ['회의록']);
	assert.deepEqual(tree.favorites, [{
		id: 'vsmm_33333333__회의록.vsmm',
		uid: 'u_a_memo',
		name: '회의록',
		format: 'markdown',
		breadcrumb: '프로젝트A'
	}]);
});
