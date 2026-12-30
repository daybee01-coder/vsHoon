import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { blocksToMarkdown, blocksToPlainText, markdownToBlocksDocument, readBlocks, VsmmStore } from '../server/vsmmStore.mjs';

test('VsmmStore persists notes in blob directory with vs Hoon VSMM format, hierarchy, and format conversion', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'htools-vsmm-'));
	try {
		const store = new VsmmStore(dir);

		const parent = await store.createNote({ name: '프로젝트', format: 'markdown' });
		const child = await store.createNote({ name: '회의록', parentId: parent.id, format: 'markdown' });
		const txtChild = await store.createNote({ name: '회의록', parentId: parent.id, format: 'text', content: '텍스트 메모' });

		// Same name under same parent & format is rejected
		await assert.rejects(() => store.createNote({ name: '회의록', parentId: parent.id, format: 'markdown' }));

		// Favorite & Tree
		await store.setFavorites([child.id], true);
		const tree = await store.getTree();
		assert.equal(tree.notes.length, 1);
		assert.equal(tree.notes[0].name, '프로젝트');
		assert.equal(tree.notes[0].children.length, 2);
		assert.equal(tree.favorites.length, 1);
		assert.equal(tree.favorites[0].breadcrumb, '프로젝트');

		// Save markdown -> stored as BlockNote JSON compatible with vs Hoon VSMM
		const saved = await store.saveNote({ id: child.id, markdown: '# 회의록\n\n- 항목 1\n- [x] 완료\n', force: false, expectedRev: child.rev });
		const fetched = await store.getNote(child.id);
		const blocks = readBlocks(fetched.content);
		assert.equal(blocks[0].type, 'heading');
		assert.match(blocksToMarkdown(blocks), /항목 1/);

		// Stale revision conflict when force is false
		await assert.rejects(
			() => store.saveNote({ id: child.id, markdown: '# 충돌', force: false, expectedRev: child.rev }),
			err => err.statusCode === 409
		);
		assert.ok(saved.rev !== child.rev);

		// Converting child ("회의록" md) to text when sibling "회의록" txt exists must be rejected
		await assert.rejects(() => store.renameOrConvert({ id: child.id, format: 'text' }));

		// Convert markdown <-> text with non-colliding name
		const converted = await store.renameOrConvert({ id: child.id, newName: '회의록_텍스트', format: 'text' });
		assert.equal(converted.format, 'text');
		assert.equal(converted.name, '회의록_텍스트');

		// Delete parent deletes descendants
		const delRes = await store.deleteNotes([parent.id], true);
		assert.equal(delRes.deleted.length, 3);
		const afterTree = await store.getTree();
		assert.equal(afterTree.notes.length, 0);
		assert.equal(txtChild.format, 'text');

		// Round-trip markdown -> blocks -> markdown
		const doc = markdownToBlocksDocument('# 제목\n\n본문 **굵게**\n');
		assert.match(blocksToMarkdown(readBlocks(doc)), /\*\*굵게\*\*/);

		// Table & divider blocks convert cleanly to plain text
		const plain = blocksToPlainText([
			{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: '표 테스트', styles: {} }] },
			{ type: 'divider' },
			{
				type: 'table',
				content: {
					type: 'tableContent',
					rows: [
						{ cells: [[{ type: 'text', text: '항목', styles: {} }], [{ type: 'text', text: '값', styles: {} }]] },
						{ cells: [[{ type: 'text', text: 'A', styles: {} }], [{ type: 'text', text: '100', styles: {} }]] }
					]
				}
			}
		]);
		assert.equal(plain, '표 테스트\n---\n항목\t값\nA\t100');
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('VSMM inline images keep their place in Markdown and plain text', () => {
	const url = '.vsmm-assets/' + 'b'.repeat(64) + '.png';
	const blocks = [{ type: 'paragraph', content: [
		{ type: 'text', text: '앞' },
		{ type: 'inlineImage', props: { url, name: 'img.png', caption: '사진', previewWidth: 96 } },
		{ type: 'text', text: '뒤' }
	] }];
	assert.equal(blocksToMarkdown(blocks).trim(), '앞![사진](' + url + ')뒤');
	assert.equal(blocksToPlainText(blocks), '앞사진뒤');
});

test('VSMM favorites keep the order chosen by the user', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'htools-vsmm-favorites-'));
	try {
		const store = new VsmmStore(dir);
		const ids = [];
		for (const name of ['가', '나', '다']) {
			ids.push((await store.createNote({ name })).id);
		}
		const [first, second, third] = ids;
		await store.setFavorites(ids, true);
		await store.moveFavorite(third, first);
		await store.moveFavorite(first, null);
		await assert.rejects(store.moveFavorite('missing', first), { statusCode: 404 });
		await assert.rejects(store.moveFavorite(first, 'missing'), { statusCode: 404 });
		await store.renameOrConvert({ id: second, newName: '하' });
		const { favorites } = await new VsmmStore(dir).getTree({ by: 'name', direction: 'asc' });
		assert.deepEqual(favorites.map(favorite => favorite.name), ['다', '하', '가']);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('VSMM snoozed reminders notify again without changing the schedule', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'htools-vsmm-snooze-'));
	try {
		const store = new VsmmStore(dir);
		const id = 'a'.repeat(32);
		const reminder = { type: 'link', href: `#vsmm-reminder/${id}`, content: [{ type: 'text', text: '알림', styles: {} }] };
		const nested = { type: 'paragraph', content: [reminder, { type: 'text', text: '우유 사기', styles: {} }] };
		const content = JSON.stringify({ version: 1, blocks: [{ type: 'paragraph', content: [{ type: 'text', text: '장보기', styles: {} }], children: [nested] }] });
		const note = await store.createNote({ name: '할 일', content });
		const dueAt = Date.now() - 1000;
		const notification = { uid: note.uid, reminderId: id, dueAt, name: '할 일', text: '우유 사기' };
		await store.writeReminders([[note.uid, dueAt, id]]);
		await assert.rejects(store.snoozeReminder(note.uid, id), { statusCode: 404 });
		assert.deepEqual(await store.claimDueReminders(), [notification]);
		assert.equal((await store.getReminders()).nextNotificationAt, null);

		const snoozedUntil = await store.snoozeReminder(note.uid, id);
		assert.ok(Math.abs(snoozedUntil - Date.now() - 3_600_000) < 5000);
		const waiting = await new VsmmStore(dir).getReminders();
		assert.deepEqual([waiting.completedReminders, waiting.nextNotificationAt], [[[note.uid, dueAt, id]], snoozedUntil]);
		assert.deepEqual(await store.claimDueReminders(), []);

		await store.writeReminders([[note.uid, dueAt, id, true, Date.now() - 1]]);
		assert.deepEqual(await store.claimDueReminders(), [notification]);
		assert.deepEqual(await store.claimDueReminders(), []);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});

test('VSMM reminders preserve past schedules and claim each pending notification once', async () => {
	const dir = mkdtempSync(join(tmpdir(), 'htools-vsmm-reminders-'));
	try {
		const store = new VsmmStore(dir);
		const note = await store.createNote({ name: '회의록' });
		const deleted = await store.createNote({ name: '삭제할 메모' });
		const now = Date.now();
		const dueAt = now + 60_000;
		const savedId = 'a'.repeat(32);
		const canceledId = 'b'.repeat(32);
		const pastId = 'c'.repeat(32);
		await assert.rejects(store.setReminder(note.uid, NaN), /유효한 날짜와 시간/);
		await assert.rejects(store.setReminder('missing', dueAt), { statusCode: 404 });
		await assert.rejects(store.setReminder(note.uid, dueAt, 'invalid'), /유효하지 않은 알림 ID/);
		await store.writeReminders([[note.uid, dueAt]]);
		await store.setReminder(note.uid, dueAt, savedId);
		await store.setReminder(note.uid, now, pastId);
		await store.setReminder(note.uid, dueAt, canceledId);
		await store.setReminder(note.uid, null, canceledId);
		await store.renameOrConvert({ id: note.id, newName: '새 회의록', format: 'text' });
		await store.deleteNotes([deleted.id]);

		const reopened = new VsmmStore(dir);
		const { reminders, completedReminders } = await reopened.getReminders();
		assert.deepEqual(reminders, [[note.uid, dueAt, 'legacy'], [note.uid, dueAt, savedId]]);
		assert.deepEqual(completedReminders, [[note.uid, now, pastId]]);
		assert.deepEqual(await reopened.claimDueReminders(), []);
		await reopened.writeReminders([[note.uid, now - 1, savedId], [note.uid, now - 2], [deleted.uid, now - 1], [note.uid, now, pastId, true]]);
		const claims = await Promise.all([reopened.claimDueReminders(), reopened.claimDueReminders()]);
		assert.deepEqual(claims.flat(), [
			{ uid: note.uid, reminderId: 'legacy', dueAt: now - 2, name: '새 회의록', text: '' },
			{ uid: note.uid, reminderId: savedId, dueAt: now - 1, name: '새 회의록', text: '' }
		]);
		const restarted = new VsmmStore(dir);
		assert.deepEqual(await restarted.claimDueReminders(), []);
		const finished = await restarted.getReminders();
		assert.deepEqual(finished.reminders, []);
		assert.deepEqual(finished.completedReminders, [[note.uid, now - 1, savedId], [note.uid, now - 2, 'legacy'], [note.uid, now, pastId]]);

		await restarted.setReminder(note.uid, dueAt, savedId);
		await restarted.setReminder(note.uid, null, pastId);
		const edited = await restarted.getReminders();
		assert.deepEqual(edited.reminders, [[note.uid, dueAt, savedId]]);
		assert.deepEqual(edited.completedReminders, [[note.uid, now - 2, 'legacy']]);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
