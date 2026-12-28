/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocksToPlainText, blogDraft, buildNoteFileName, defaultNoteName, ensureHeadingTitle, equivalentMarkdown, extractHeadingTitle, extractNoteFilePrefix, formatNoteFilePrefix, isTextNote, markdownToPlainText, newPage, noteContentToPlainText, noteFormat, noteLinkHref, noteName, noteSuffix, parseNoteLink, plainTextToBlocksDocument, readBlocks, replaceHeadingTitle, resolveNewNoteTarget, resolveRenameTarget, sanitizeHeadingFileName, stripNoteFilePrefix, textChange, validName, writeBlocks } from './page';

test('BlockNote JSON preserves nested blocks, heading punctuation and formatting', () => {
	const blocks = readBlocks(newPage('A #title *and* &copy;')).concat({
		id: 'list',
		type: 'checkListItem',
		props: { checked: true },
		children: [{ id: 'nested', type: 'paragraph', content: [{ type: 'text', text: '메모', styles: { bold: true } }] }]
	});
	assert.deepEqual(readBlocks('\ufeff' + writeBlocks(blocks).replace(/\n/g, '\r\n')), blocks);
});

test('Invalid and future versions are rejected before a save can overwrite them', () => {
	for (const source of ['', 'null', '{"version":2,"blocks":[]}', '{"version":1,"blocks":[null]}', '{"version":1,"blocks":[{}]}']) {
		assert.throws(() => readBlocks(source));
	}
});

test('Legacy Markdown allows equivalent formatting and detects lost content', () => {
	const source = '\ufeff# 제목\r\n\r\n[링크][ref]\r\n\r\n[ref]: https://example.com\r\n';
	assert.equal(equivalentMarkdown(source, '# 제목\n\n[링크](https://example.com)'), true);
	assert.equal(equivalentMarkdown(source, '# 제목\n\n링크'), false);
	assert.equal(equivalentMarkdown('<!-- retained -->\n\n본문', '본문'), false);
	assert.equal(equivalentMarkdown('\ufeff \r\n\t\r\n', ''), true);
});

test('Text edits preserve source outside the edit and keep CRLF together', () => {
	for (const [before, after] of [['한글\r\n둘째', '한글\r\n셋째'], ['x\r\ny', 'x\rz'], ['x\r\ny', 'x\ny']]) {
		const change = textChange(before, after);
		assert.equal(before.slice(0, change.start) + change.text + before.slice(change.end), after);
		assert.notEqual(before.slice(change.start - 1, change.start + 1), '\r\n');
		assert.notEqual(before.slice(change.end - 1, change.end + 1), '\r\n');
	}
});

test('Blog export maps the page heading to the HAMAa title and renders the body as HTML', () => {
	const source = '# 메모 **초안**\n\n## 섹션\n\n- 첫째\n- 둘째\n\n[링크](https://example.com)';
	assert.deepEqual(blogDraft(source, 'fallback'), {
		title: '메모 초안',
		content: '<h2>섹션</h2>\n<ul>\n<li>첫째</li>\n<li>둘째</li>\n</ul>\n<p><a href="https://example.com">링크</a></p>',
		published: false
	});
	assert.deepEqual(blogDraft('# A \\#title \\*and\\* \\&copy;', 'fallback'), {
		title: 'A #title *and* &copy;',
		content: '<p></p>',
		published: false
	});
});

test('Blog export escapes raw HTML and excludes unsafe and local asset URLs', () => {
	const source = [
		'<img src=x onerror=alert(1)>',
		'[unsafe](javascript:alert%281%29)',
		'![private](file:///C:/photo.png)',
		'![relative](assets/relative.png)',
		'![ok](https://example.com/image.png)'
	].join('\n\n');
	const draft = blogDraft(source, 'Untitled');
	assert.equal(draft.title, 'Untitled');
	assert.deepEqual(draft.content.match(/<(?:img|a)\b[^>]*>/g), ['<img src="https://example.com/image.png" alt="ok">']);
	assert.match(draft.content, /&lt;img/);
});

test('File names work across platforms without allowing path separators or reserved names', () => {
	assert.deepEqual(['프로젝트 계획', 'name.v2', '', '.', '..', 'folder/other', 'folder\\other', 'CON', 'NUL.txt', 'LPT¹.data', 'name.', 'a'.repeat(201)].map(validName),
		[true, true, false, false, false, false, false, false, false, false, false, false]);
	assert.deepEqual(['메모.vsmm.md', '기존.MD', 'v1.2.VSMM.MD', '평문.TXT'].map(noteName), ['메모', '기존', 'v1.2', '평문']);
	assert.deepEqual(['메모.vsmm', '메모.VSMM.MD', 'text.MD', 'memo.txt', 'folder'].map(noteSuffix), ['.vsmm', '.VSMM.MD', '.MD', '.txt', '']);
	assert.deepEqual(['memo.txt', 'memo.TXT', 'memo.vsmm', 'memo.md'].map(isTextNote), [true, true, false, false]);
	assert.deepEqual(['memo.txt', 'memo.vsmm', 'memo.vsmm.md'].map(noteFormat), ['text', 'markdown', 'markdown']);
});

test('Default note name formats YYYYMMDD_HHmmss.md or .txt and avoids collisions', () => {
	const fixed = new Date(2026, 11, 1, 9, 5, 7);
	assert.equal(defaultNoteName(fixed), '20261201_090507.md');
	assert.equal(defaultNoteName(fixed, undefined, 'text'), '20261201_090507.txt');
	assert.equal(defaultNoteName(fixed, new Set(['20261201_090507', '20261201_090507_1'])), '20261201_090507_2.md');
	assert.equal(defaultNoteName(fixed, new Set(['20261201_090507']), 'text'), '20261201_090507_1.txt');
});

test('New note target defaults to Markdown (.vsmm) and supports explicit or preferred Text (.txt)', () => {
	assert.deepEqual(resolveNewNoteTarget('회의록'), { name: '회의록', format: 'markdown', extension: '.vsmm' });
	assert.deepEqual(resolveNewNoteTarget('회의록.md'), { name: '회의록', format: 'markdown', extension: '.vsmm' });
	assert.deepEqual(resolveNewNoteTarget('회의록.txt'), { name: '회의록', format: 'text', extension: '.txt' });
	assert.deepEqual(resolveNewNoteTarget('메모', 'text'), { name: '메모', format: 'text', extension: '.txt' });
	assert.deepEqual(resolveNewNoteTarget('메모.md', 'text'), { name: '메모', format: 'markdown', extension: '.vsmm' });
	assert.deepEqual(resolveNewNoteTarget('메모.TXT', 'markdown'), { name: '메모', format: 'text', extension: '.txt' });
});

test('Internal note hyperlinks encode and parse valid uids and strip href from blog export', () => {
	const href = noteLinkHref('note_ab12');
	assert.equal(href, '#vsmm-note/note_ab12');
	assert.equal(parseNoteLink(href), 'note_ab12');
	assert.equal(parseNoteLink('https://example.com'), undefined);
	assert.equal(parseNoteLink('#vsmm-note/bad/id'), undefined);
	const draft = blogDraft('참고: [하위 메모](#vsmm-note/note_ab12)', '제목');
	assert.equal(draft.content.includes('href="#vsmm-note'), false);
	assert.match(draft.content, /하위 메모/);
});

test('Heading title extraction, filename sanitization, and heading replacement stay synchronized', () => {
	const doc = newPage('초기 제목');
	assert.equal(extractHeadingTitle(doc, false), '초기 제목');
	const updated = replaceHeadingTitle(doc, '변경된 제목', false);
	assert.ok(updated);
	assert.equal(extractHeadingTitle(updated, false), '변경된 제목');
	assert.equal(replaceHeadingTitle(updated, '변경된 제목', false), undefined);

	const legacy = '\ufeff# 기존 마크다운\r\n\r\n본문\r\n';
	assert.equal(extractHeadingTitle(legacy, true), '기존 마크다운');
	const updatedLegacy = replaceHeadingTitle(legacy, '새 마크다운', true);
	assert.equal(updatedLegacy, '\ufeff# 새 마크다운\r\n\r\n본문\r\n');

	assert.equal(sanitizeHeadingFileName('  2026/12/01: 회의?  '), '2026 12 01 회의');
	assert.equal(sanitizeHeadingFileName('CON'), undefined);
	assert.equal(sanitizeHeadingFileName('   '), undefined);
});

test('Missing leading H1 heading is automatically generated for BlockNote and legacy Markdown notes', () => {
	const bodyOnly = writeBlocks([{ type: 'paragraph', content: [{ type: 'text', text: '본문', styles: {} }] }]);
	const withHeading = ensureHeadingTitle(bodyOnly, '자동 제목', false);
	assert.ok(withHeading);
	assert.equal(extractHeadingTitle(withHeading, false), '자동 제목');
	assert.equal(readBlocks(withHeading).length, 2);
	assert.equal(ensureHeadingTitle(withHeading, '다른 제목', false), undefined);

	const emptyDoc = writeBlocks([]);
	const fromEmpty = ensureHeadingTitle(emptyDoc, '빈 문서', false);
	assert.ok(fromEmpty);
	assert.equal(extractHeadingTitle(fromEmpty, false), '빈 문서');
	assert.equal(readBlocks(fromEmpty).length, 2);

	const legacyNoHeading = '본문만 있는 문서\n';
	assert.equal(ensureHeadingTitle(legacyNoHeading, '마크다운 제목', true), '# 마크다운 제목\n\n본문만 있는 문서\n');
	assert.equal(replaceHeadingTitle(legacyNoHeading, '변경 제목', true), '# 변경 제목\n\n본문만 있는 문서\n');
});

test('Leading heading levels H2 through H6 are preserved across ensure, extract, and rename', () => {
	for (const level of [2, 3, 4, 5, 6] as const) {
		const doc = writeBlocks([
			{ type: 'heading', props: { level, isToggleable: level === 3 }, content: [{ type: 'text', text: `제목 H${level}`, styles: {} }] },
			{ type: 'paragraph', content: [{ type: 'text', text: '본문', styles: {} }] }
		]);
		assert.equal(extractHeadingTitle(doc, false), `제목 H${level}`);
		assert.equal(ensureHeadingTitle(doc, '대체 제목', false), undefined);
		const renamed = replaceHeadingTitle(doc, `변경 H${level}`, false);
		assert.ok(renamed);
		const blocks = readBlocks(renamed) as Array<{ type: string; props?: { level?: number; isToggleable?: boolean } }>;
		assert.equal(blocks.length, 2);
		assert.equal(blocks[0].type, 'heading');
		assert.equal(blocks[0].props?.level, level);
		assert.equal(blocks[0].props?.isToggleable, level === 3);
		assert.equal(extractHeadingTitle(renamed, false), `변경 H${level}`);
	}

	const legacyH2 = '\ufeff## 기존 소제목\r\n\r\n본문\r\n';
	assert.equal(extractHeadingTitle(legacyH2, true), '기존 소제목');
	assert.equal(ensureHeadingTitle(legacyH2, '대체 제목', true), undefined);
	assert.equal(replaceHeadingTitle(legacyH2, '변경 소제목', true), '\ufeff## 변경 소제목\r\n\r\n본문\r\n');
	assert.equal(replaceHeadingTitle('\ufeff## 변경 소제목\r\n\r\n본문\r\n', '변경 소제목', true), undefined);
});

test('Rename target resolves explicit extension overrides and format toggles cleanly', () => {
	assert.deepEqual(resolveRenameTarget('새이름', '.vsmm'), { name: '새이름', format: 'markdown', extension: '.vsmm' });
	assert.deepEqual(resolveRenameTarget('새이름', '.vsmm.md'), { name: '새이름', format: 'markdown', extension: '.vsmm.md' });
	assert.deepEqual(resolveRenameTarget('새이름.txt', '.vsmm'), { name: '새이름', format: 'text', extension: '.txt' });
	assert.deepEqual(resolveRenameTarget('새이름', '.vsmm', 'text'), { name: '새이름', format: 'text', extension: '.txt' });
	assert.deepEqual(resolveRenameTarget('새이름.md', '.txt'), { name: '새이름', format: 'markdown', extension: '.vsmm' });
	assert.deepEqual(resolveRenameTarget('새이름', '.txt', 'markdown'), { name: '새이름', format: 'markdown', extension: '.vsmm' });
	assert.deepEqual(resolveRenameTarget('새이름.md', '.vsmm.md'), { name: '새이름', format: 'markdown', extension: '.vsmm.md' });
});

test('BlockNote blocks convert to formatted plain text without Markdown syntax', () => {
	const blocks = [
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: '프로젝트 계획', styles: {} }] },
		{
			type: 'paragraph',
			content: [
				{ type: 'text', text: '중요한 ', styles: { bold: true } },
				{ type: 'text', text: 'my_var_name', styles: { code: true } },
				{ type: 'text', text: ' 및 ', styles: {} },
				{ type: 'link', href: 'https://example.com', content: [{ type: 'text', text: '참고 링크', styles: {} }] }
			]
		},
		{ type: 'paragraph', content: [] },
		{
			type: 'bulletListItem',
			content: [{ type: 'text', text: '첫째', styles: {} }],
			children: [
				{ type: 'bulletListItem', content: [{ type: 'text', text: '하위 항목', styles: {} }], children: [] }
			]
		},
		{ type: 'numberedListItem', props: { start: 1 }, content: [{ type: 'text', text: '단계 A', styles: {} }] },
		{ type: 'numberedListItem', props: {}, content: [{ type: 'text', text: '단계 B', styles: {} }] },
		{ type: 'checkListItem', props: { checked: true }, content: [{ type: 'text', text: '완료됨', styles: {} }] },
		{ type: 'checkListItem', props: { checked: false }, content: [{ type: 'text', text: '남은 작업', styles: {} }] },
		{ type: 'codeBlock', props: { language: 'ts' }, content: [{ type: 'text', text: 'const x = 1;\nconsole.log(x);', styles: {} }] },
		{
			type: 'table',
			content: {
				type: 'tableContent',
				rows: [
					{ cells: [[{ type: 'text', text: '항목', styles: {} }], [{ type: 'text', text: '상태', styles: {} }]] },
					{ cells: [{ type: 'tableCell', content: [{ type: 'text', text: '패치', styles: {} }] }, { type: 'tableCell', content: [{ type: 'text', text: '완료', styles: {} }] }] }
				]
			}
		}
	];

	assert.equal(blocksToPlainText(blocks), [
		'프로젝트 계획',
		'중요한 my_var_name 및 참고 링크',
		'',
		'• 첫째',
		'  • 하위 항목',
		'1. 단계 A',
		'2. 단계 B',
		'[x] 완료됨',
		'[ ] 남은 작업',
		'const x = 1;',
		'console.log(x);',
		'항목\t상태',
		'패치\t완료'
	].join('\n'));
});

test('Note format conversion round-trips between BlockNote/Markdown and plain text without data loss', () => {
	const vsmm = writeBlocks([
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: '회의록', styles: {} }] },
		{ type: 'paragraph', content: [{ type: 'text', text: '안건 1', styles: {} }] },
		{ type: 'bulletListItem', content: [{ type: 'text', text: '세부 내용', styles: {} }] }
	]);
	assert.equal(noteContentToPlainText(vsmm, '.vsmm'), '회의록\n안건 1\n• 세부 내용\n');

	const legacyMd = '# 제목\n\n**강조** 텍스트\n\n- 항목 1\n- [x] 체크\n\n```js\nconst a = 1;\n```\n';
	assert.equal(markdownToPlainText(legacyMd), '제목\n강조 텍스트\n• 항목 1\n[x] 체크\nconst a = 1;');

	const backToVsmm = plainTextToBlocksDocument('회의록\n안건 1\n세부 내용\n', '회의록');
	assert.equal(extractHeadingTitle(backToVsmm, false), '회의록');
	assert.equal(blocksToPlainText(readBlocks(backToVsmm)), '회의록\n안건 1\n세부 내용');

	const plainWithoutMatchingTitle = plainTextToBlocksDocument('첫 줄 내용\n둘째 줄', '메모 제목');
	assert.equal(extractHeadingTitle(plainWithoutMatchingTitle, false), '메모 제목');
	assert.equal(blocksToPlainText(readBlocks(plainWithoutMatchingTitle)), '메모 제목\n첫 줄 내용\n둘째 줄');
});

test('Unique filename prefixes are built, extracted, and stripped cleanly without touching legacy or date names', () => {
	const prefix = formatNoteFilePrefix('A1B2C3D4');
	assert.equal(prefix, 'vsmm_a1b2c3d4__');
	const fileName = buildNoteFileName(prefix, '회의록', '.vsmm');
	assert.equal(fileName, 'vsmm_a1b2c3d4__회의록.vsmm');

	assert.equal(extractNoteFilePrefix(fileName), 'vsmm_a1b2c3d4__');
	assert.equal(extractNoteFilePrefix('vsmm_a1b2c3d4__회의록.txt'), 'vsmm_a1b2c3d4__');
	assert.equal(extractNoteFilePrefix('vsmm_a1b2c3d4__회의록.vsmm.md'), 'vsmm_a1b2c3d4__');
	assert.equal(extractNoteFilePrefix('회의록.vsmm'), '');
	assert.equal(extractNoteFilePrefix('20261207__회의록.vsmm'), '');
	assert.equal(extractNoteFilePrefix('vsmm_a1b2c3d4__.vsmm'), '');

	assert.deepEqual(
		['vsmm_a1b2c3d4__회의록.vsmm', 'vsmm_a1b2c3d4__회의록.txt', 'vsmm_a1b2c3d4__회의록.vsmm.md', '회의록.vsmm', '20261207__회의록.vsmm', 'vsmm_a1b2c3d4__.vsmm'].map(stripNoteFilePrefix),
		['회의록.vsmm', '회의록.txt', '회의록.vsmm.md', '회의록.vsmm', '20261207__회의록.vsmm', 'vsmm_a1b2c3d4__.vsmm']
	);

	assert.deepEqual(
		['vsmm_a1b2c3d4__회의록.vsmm', 'vsmm_a1b2c3d4__회의록.txt', 'vsmm_a1b2c3d4__회의록.vsmm.md', 'vsmm_a1b2c3d4__회의록', '회의록.vsmm', '20261207__회의록.vsmm', 'vsmm_a1b2c3d4__.vsmm'].map(noteName),
		['회의록', '회의록', '회의록', '회의록', '회의록', '20261207__회의록', 'vsmm_a1b2c3d4__']
	);
});

test('inline images preserve their position, captions and sizes across VSMM saves', () => {
	const image = { type: 'inlineImage', props: { url: '.vsmm-assets/' + 'a'.repeat(64) + '.png', caption: '예시', previewWidth: 96 } };
	const blocks = [{ type: 'paragraph', content: [
		{ type: 'text', text: '앞', styles: { bold: true } }, image, image, { type: 'text', text: '뒤', styles: {} }
	] }];
	const saved = readBlocks(writeBlocks(blocks));
	assert.deepEqual(saved, blocks);
	assert.equal(blocksToPlainText(saved), '앞예시예시뒤');
});

test('inline images in the first heading survive title synchronization', () => {
	const image = { type: 'inlineImage', props: { name: 'capture.png', previewWidth: 400 } };
	const source = writeBlocks([{ type: 'heading', content: [
		{ type: 'text', text: '제', styles: {} }, image, { type: 'text', text: '목', styles: {} }
	] }]);
	assert.equal(extractHeadingTitle(source, false), '제목');
	assert.equal(replaceHeadingTitle(source, '제목', false), undefined);
	const renamed = replaceHeadingTitle(source, '새 제목', false);
	assert.ok(renamed);
	assert.deepEqual(readBlocks(renamed), [{
		type: 'heading', content: [{ type: 'text', text: '새 제목', styles: {} }, image]
	}]);
});
