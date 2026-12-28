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
