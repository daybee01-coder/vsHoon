/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	canConvert,
	convertTemplate,
	htmlToMarkdown,
	htmlToText,
	jsonToText,
	markdownToHtml,
	markdownToText,
	textToHtml,
	textToJson,
	textToMarkdown,
	textToUnicode,
	unicodeToText
} from './converter';

test('Markdown to HTML renders headings, formatting, links, code, tables, and task lists', () => {
	const md = [
		'# 제목',
		'',
		'**굵게** 그리고 *기울임* 및 ~~취소선~~',
		'',
		'- [x] 완료됨',
		'- [ ] 진행중',
		'',
		'| 항목 | 값 |',
		'| --- | --- |',
		'| A | 1 |',
		'',
		'```ts',
		'const x = 1;',
		'```'
	].join('\n');

	const html = markdownToHtml(md);
	assert.match(html, /<h1>제목<\/h1>/);
	assert.match(html, /<strong>굵게<\/strong>/);
	assert.match(html, /<em>기울임<\/em>/);
	assert.match(html, /<s>취소선<\/s>/);
	assert.match(html, /<input type="checkbox" disabled checked>/);
	assert.match(html, /<table>[\s\S]*<th>항목<\/th>[\s\S]*<td>1<\/td>/);
	assert.match(html, /<code class="language-ts">const x = 1;\n<\/code>/);
});

test('HTML to Markdown converts headings, lists, blockquotes, links, code blocks, and tables', () => {
	const html = [
		'<h1>문서 제목</h1>',
		'<p>본문 <strong>강조</strong>와 <em>기울임</em>, <code>inline()</code>, <a href="https://example.com">링크</a></p>',
		'<blockquote><p>인용문</p></blockquote>',
		'<ul><li><input type="checkbox" checked> 체크됨</li><li>항목 2<ul><li>하위 항목</li></ul></li></ul>',
		'<pre><code class="language-js">console.log(&quot;hi&quot;);\n</code></pre>',
		'<table><thead><tr><th>이름</th><th>설명</th></tr></thead><tbody><tr><td>VSMM</td><td>메모</td></tr></tbody></table>',
		'<script>alert(1)</script>'
	].join('\n');

	const md = htmlToMarkdown(html);
	assert.equal(md.includes('alert(1)'), false);
	assert.match(md, /^# 문서 제목/m);
	assert.match(md, /\*\*강조\*\*와 \*기울임\*, `inline\(\)`, \[링크\]\(https:\/\/example\.com\)/);
	assert.match(md, /^> 인용문$/m);
	assert.match(md, /^- \[x\] 체크됨$/m);
	assert.match(md, /^  - 하위 항목$/m);
	assert.match(md, /```js\nconsole\.log\("hi"\);\n```/);
	assert.match(md, /\| 이름 \| 설명 \|\n\| --- \| --- \|\n\| VSMM \| 메모 \|/);
});

test('HTML/Markdown/Text conversions strip markup or escape plain text cleanly', () => {
	assert.equal(
		htmlToText('<h1>제목</h1><p>첫 줄<br>둘째 &amp; 셋째</p><script>x()</script>'),
		'제목\n\n첫 줄\n둘째 & 셋째'
	);
	assert.equal(
		textToHtml('첫 줄 <tag>\n둘째 줄\n\n새 문단'),
		'<p>첫 줄 &lt;tag&gt;<br>\n둘째 줄</p>\n<p>새 문단</p>'
	);
	assert.equal(
		textToHtml('위\n\n\n\n아래'),
		'<p>위</p>\n<p><br></p>\n<p><br></p>\n<p>아래</p>'
	);
	assert.equal(
		textToMarkdown('# 제목아님\n*별표* 테스트\n\n둘째 문단'),
		'\\# 제목아님  \n\\*별표\\* 테스트\n\n둘째 문단'
	);
	assert.equal(
		textToMarkdown('위\n\n\n\n아래'),
		'위\n\n<br>\n<br>\n\n아래'
	);
	assert.equal(
		markdownToText('# 제목\n\n**굵게** [링크](https://example.com)'),
		'제목\n\n굵게 링크'
	);
});

test('Unicode and Text conversions handle Korean, ASCII option, and surrogate/U+ forms', () => {
	assert.equal(textToUnicode('가A'), '\\uAC00\\u0041');
	assert.equal(textToUnicode('가A', true), '\\uAC00A');
	assert.equal(unicodeToText('\\uAC00\\u0041 \\u{1F600} U+D55C'), '가A 😀 한');
	assert.equal(convertTemplate('안녕\nA', 'text', 'unicode', { preserveAscii: true }), '\\uC548\\uB155\nA');
	assert.equal(convertTemplate('\\uC548\\uB155\nA', 'unicode', 'text'), '안녕\nA');
});

test('Text to JSON object parses key-value pairs, JSON strings, TSV tables, and plain text', () => {
	assert.deepEqual(
		JSON.parse(textToJson('name: 홍길동\nage: 30\nactive: true\nnote: null')),
		{ name: '홍길동', age: 30, active: true, note: null }
	);
	assert.deepEqual(
		JSON.parse(textToJson('host=localhost\nport=8080')),
		{ host: 'localhost', port: 8080 }
	);
	assert.deepEqual(
		JSON.parse(textToJson('{"a":1,"b":"ok"}')),
		{ a: 1, b: 'ok' }
	);
	assert.deepEqual(
		JSON.parse(textToJson('이름\t나이\n철수\t25\n영희\t28')),
		{ items: [{ 이름: '철수', 나이: 25 }, { 이름: '영희', 나이: 28 }] }
	);
	assert.deepEqual(
		JSON.parse(textToJson('한 줄 텍스트')),
		{ text: '한 줄 텍스트' }
	);
	assert.equal(jsonToText('{"name":"홍길동","age":30}'), 'name: 홍길동\nage: 30');
});

test('All requested template conversion pairs are enabled and handle empty input', () => {
	const pairs: [Parameters<typeof canConvert>[0], Parameters<typeof canConvert>[1]][] = [
		['html', 'md'],
		['md', 'html'],
		['html', 'text'],
		['text', 'html'],
		['text', 'md'],
		['md', 'text'],
		['text', 'unicode'],
		['unicode', 'text'],
		['text', 'json']
	];
	for (const [from, to] of pairs) {
		assert.equal(canConvert(from, to), true);
		assert.equal(convertTemplate('', from, to), to === 'json' ? '{}' : '');
	}
});
