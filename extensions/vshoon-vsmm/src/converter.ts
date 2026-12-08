/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import MarkdownIt from 'markdown-it';
import type { TemplateFormat } from './protocol';

const markdownRenderer = new MarkdownIt({ html: true, linkify: true, breaks: false });

export interface ConvertOptions {
	readonly preserveAscii?: boolean;
}

export const templateTargets: Readonly<Record<TemplateFormat, readonly TemplateFormat[]>> = {
	html: ['md', 'text'],
	md: ['html', 'text'],
	text: ['html', 'md', 'unicode', 'json'],
	unicode: ['text'],
	json: ['text']
};

export function availableTargets(source: TemplateFormat): readonly TemplateFormat[] {
	return templateTargets[source];
}

export function canConvert(source: TemplateFormat, target: TemplateFormat): boolean {
	return templateTargets[source].includes(target);
}

/** Converts input text from one template format to another. */
export function convertTemplate(input: string, source: TemplateFormat, target: TemplateFormat, options?: ConvertOptions): string {
	if (source === target) {
		return input;
	}
	switch (`${source}->${target}`) {
		case 'html->md':
			return htmlToMarkdown(input);
		case 'md->html':
			return markdownToHtml(input);
		case 'html->text':
			return htmlToText(input);
		case 'text->html':
			return textToHtml(input);
		case 'text->md':
			return textToMarkdown(input);
		case 'md->text':
			return markdownToText(input);
		case 'text->unicode':
			return textToUnicode(input, options?.preserveAscii ?? false);
		case 'unicode->text':
			return unicodeToText(input);
		case 'text->json':
			return textToJson(input);
		case 'json->text':
			return jsonToText(input);
		default:
			return input;
	}
}

/** Converts Markdown source into clean HTML, including GFM tables and task lists. */
export function markdownToHtml(markdown: string): string {
	const source = markdown.replace(/^\ufeff/, '');
	if (!source.trim()) {
		return '';
	}
	const rendered = markdownRenderer.render(source);
	return rendered
		.replace(/<li>\[([ xX])\]\s*/g, (_, mark: string) =>
			`<li class="task-list-item"><input type="checkbox" disabled${mark.toLowerCase() === 'x' ? ' checked' : ''}> `
		)
		.trim();
}

/** Converts Markdown source into clean plain text without markup syntax. */
export function markdownToText(markdown: string): string {
	const html = markdownToHtml(markdown);
	return html ? htmlToText(html) : '';
}

/** Converts plain text into escaped HTML paragraphs while preserving line breaks and blank lines. */
export function textToHtml(text: string): string {
	const clean = text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/^[ \t]+$/gm, '');
	if (!clean.trim()) {
		return '';
	}
	const parts = clean.replace(/^\n+|\n+$/g, '').split(/(\n{2,})/);
	const chunks: string[] = [];
	for (const part of parts) {
		if (!part) {
			continue;
		}
		if (/^\n{2,}$/.test(part)) {
			const extraBlankLines = part.length - 2;
			for (let index = 0; index < extraBlankLines; index++) {
				chunks.push('<p><br></p>');
			}
		} else {
			chunks.push(`<p>${escapeHtml(part).replace(/\n/g, '<br>\n')}</p>`);
		}
	}
	return chunks.join('\n');
}

/** Converts plain text into clean Markdown paragraphs, preserving single line breaks and multiple blank lines. */
export function textToMarkdown(text: string): string {
	const clean = text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/^[ \t]+$/gm, '');
	if (!clean.trim()) {
		return '';
	}
	const escapeLine = (line: string) => line
		.replace(/([\\`*_~[\]])/g, '\\$1')
		.replace(/^([ \t]*)(#{1,6}|>|[-+*])(?=[ \t])/, '$1\\$2')
		.replace(/^([ \t]*)(\d+)\.(?=[ \t])/, '$1$2\\.');

	const parts = clean.replace(/^\n+|\n+$/g, '').split(/(\n{2,})/);
	const chunks: string[] = [];
	for (const part of parts) {
		if (!part) {
			continue;
		}
		if (/^\n{2,}$/.test(part)) {
			const extraBlankLines = part.length - 2;
			if (extraBlankLines > 0) {
				chunks.push('\n\n' + Array.from({ length: extraBlankLines }, () => '<br>').join('\n') + '\n\n');
			} else {
				chunks.push('\n\n');
			}
		} else {
			chunks.push(part.split('\n').map(escapeLine).join('  \n'));
		}
	}
	return chunks.join('');
}

/** Converts plain text into `\uXXXX` Unicode escape sequences. */
export function textToUnicode(text: string, preserveAscii = false): string {
	const clean = text.replace(/^\ufeff/, '');
	if (!clean) {
		return '';
	}
	let result = '';
	for (let index = 0; index < clean.length; index++) {
		const code = clean.charCodeAt(index);
		if (code === 0x0a || code === 0x0d) {
			result += clean[index];
		} else if (preserveAscii && code <= 0x7f) {
			result += clean[index];
		} else {
			result += '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
		}
	}
	return result;
}

/** Decodes `\uXXXX`, `\u{XXXXX}`, and `U+XXXX` Unicode escape sequences back into text. */
export function unicodeToText(input: string): string {
	const clean = input.replace(/^\ufeff/, '');
	if (!clean) {
		return '';
	}
	return clean
		.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (match, hex: string) => {
			const code = Number.parseInt(hex, 16);
			return code <= 0x10ffff ? String.fromCodePoint(code) : match;
		})
		.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
		.replace(/\bU\+([0-9a-fA-F]{4,6})\b/g, (match, hex: string) => {
			const code = Number.parseInt(hex, 16);
			return code <= 0x10ffff ? String.fromCodePoint(code) : match;
		});
}

/** Converts plain text (JSON, key:value / key=value pairs, TSV, or plain lines) into a formatted JSON object. */
export function textToJson(text: string): string {
	const clean = text.replace(/^\ufeff/, '').replace(/\r\n/g, '\n').trim();
	if (!clean) {
		return '{}';
	}
	try {
		const parsed: unknown = JSON.parse(clean);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return JSON.stringify(parsed, undefined, 2);
		}
		return JSON.stringify({ value: parsed }, undefined, 2);
	} catch {
		// Not valid raw JSON; continue with structured text parsing.
	}

	const lines = clean.split('\n');
	const nonEmpty = lines.map(line => line.trim()).filter(Boolean);

	// Check key: value or key=value lines.
	const pairs: [string, unknown][] = [];
	let allKeyValue = nonEmpty.length > 0;
	for (const line of nonEmpty) {
		const match = /^([^:=\s][^:=]*?)\s*[:=]\s*(.*)$/.exec(line);
		if (!match) {
			allKeyValue = false;
			break;
		}
		pairs.push([match[1].trim(), parseScalarValue(match[2].trim())]);
	}
	if (allKeyValue && pairs.length > 0) {
		const result: Record<string, unknown> = {};
		for (const [key, value] of pairs) {
			if (Object.hasOwn(result, key)) {
				const existing = result[key];
				result[key] = Array.isArray(existing) ? [...existing, value] : [existing, value];
			} else {
				result[key] = value;
			}
		}
		return JSON.stringify(result, undefined, 2);
	}

	// Check tab-separated table (header row + data rows).
	if (nonEmpty.length >= 2 && nonEmpty.every(line => line.includes('\t'))) {
		const headers = lines[0].split('\t').map(cell => cell.trim());
		if (headers.length >= 2 && headers.every(Boolean)) {
			const items = lines.slice(1).filter(line => line.trim()).map(row => {
				const cells = row.split('\t');
				const record: Record<string, unknown> = {};
				headers.forEach((header, idx) => {
					record[header] = parseScalarValue((cells[idx] ?? '').trim());
				});
				return record;
			});
			return JSON.stringify({ items }, undefined, 2);
		}
	}

	if (lines.length === 1) {
		return JSON.stringify({ text: clean }, undefined, 2);
	}
	return JSON.stringify({ text: clean, lines }, undefined, 2);
}

/** Converts a JSON object back into readable plain text lines. */
export function jsonToText(input: string): string {
	const clean = input.replace(/^\ufeff/, '').trim();
	if (!clean) {
		return '';
	}
	try {
		const parsed: unknown = JSON.parse(clean);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			const entries = Object.entries(parsed as Record<string, unknown>);
			if (entries.length === 1 && entries[0][0] === 'text' && typeof entries[0][1] === 'string') {
				return entries[0][1];
			}
			if (entries.length === 2 && typeof (parsed as Record<string, unknown>).text === 'string' && Array.isArray((parsed as Record<string, unknown>).lines)) {
				return (parsed as Record<string, unknown>).text as string;
			}
			return entries
				.map(([key, value]) => `${key}: ${typeof value === 'object' && value !== null ? JSON.stringify(value) : String(value)}`)
				.join('\n');
		}
		return typeof parsed === 'string' ? parsed : JSON.stringify(parsed, undefined, 2);
	} catch {
		return clean;
	}
}

function parseScalarValue(raw: string): unknown {
	if (!raw) {
		return '';
	}
	if (raw === 'true') {
		return true;
	}
	if (raw === 'false') {
		return false;
	}
	if (raw === 'null') {
		return null;
	}
	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) {
		const num = Number(raw);
		if (Number.isFinite(num)) {
			return num;
		}
	}
	if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']')) || (raw.startsWith('"') && raw.endsWith('"'))) {
		try {
			return JSON.parse(raw);
		} catch {
			return raw;
		}
	}
	return raw;
}

function escapeHtml(text: string): string {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

interface HtmlText {
	readonly kind: 'text';
	readonly text: string;
}

interface HtmlElement {
	readonly kind: 'element';
	readonly tag: string;
	readonly attrs: Record<string, string>;
	readonly children: HtmlNode[];
}

type HtmlNode = HtmlText | HtmlElement;

const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const ignoredTags = new Set(['script', 'style', 'noscript', 'template', 'head', 'title']);
const blockTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'article', 'main', 'header', 'footer', 'nav', 'aside', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'pre', 'hr']);

/** Converts HTML source into readable plain text. */
export function htmlToText(html: string): string {
	const source = html.replace(/^\ufeff/, '');
	if (!source.trim()) {
		return '';
	}
	const root = parseHtml(source);
	return renderPlainChildren(root.children, false)
		.replace(/^[ \t]+$/gm, '')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

function renderPlainChildren(nodes: readonly HtmlNode[], inPre: boolean): string {
	let output = '';
	for (const node of nodes) {
		if (node.kind === 'text') {
			output += inPre ? node.text : collapseText(node.text);
			continue;
		}
		if (ignoredTags.has(node.tag)) {
			continue;
		}
		if (node.tag === 'br') {
			output += '\n';
		} else if (node.tag === 'hr') {
			output += '\n\n';
		} else if (node.tag === 'img') {
			output += (node.attrs.alt ?? '').trim();
		} else if (node.tag === 'pre') {
			const content = rawText(node.children).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
			output += `\n\n${content}\n\n`;
		} else if (node.tag === 'tr') {
			const cells = node.children
				.filter((child): child is HtmlElement => child.kind === 'element' && (child.tag === 'th' || child.tag === 'td'))
				.map(cell => renderPlainChildren(cell.children, false).trim().replace(/\s+/g, ' '));
			if (cells.length) {
				output += `\n${cells.join('\t')}\n`;
			}
		} else if (node.tag === 'li') {
			const inner = renderPlainChildren(node.children, false).trim();
			if (inner) {
				output += `\n${inner}\n`;
			}
		} else if (blockTags.has(node.tag)) {
			const inner = renderPlainChildren(node.children, inPre).trim();
			if (inner) {
				output += `\n\n${inner}\n\n`;
			}
		} else {
			output += renderPlainChildren(node.children, inPre);
		}
	}
	return output;
}

/** Converts HTML source into clean GFM-compatible Markdown. */
export function htmlToMarkdown(html: string): string {
	const source = html.replace(/^\ufeff/, '');
	if (!source.trim()) {
		return '';
	}
	const root = parseHtml(source);
	const output = renderChildren(root.children, { inPre: false, listDepth: 0 })
		.replace(/^[ \t]+$/gm, '')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
	return output;
}

function parseHtml(source: string): HtmlElement {
	const root: HtmlElement = { kind: 'element', tag: 'root', attrs: {}, children: [] };
	const stack: HtmlElement[] = [root];
	const tokenPattern = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>|<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^<>'"=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/gi;

	let match: RegExpExecArray | null;
	while ((match = tokenPattern.exec(source)) !== null) {
		const [full, closeTag, openTag, rawAttrs, selfClose, text] = match;
		if (full.startsWith('<!--') || /^<!DOCTYPE/i.test(full)) {
			continue;
		}
		const current = stack[stack.length - 1];
		if (text !== undefined) {
			current.children.push({ kind: 'text', text: decodeEntities(text) });
			continue;
		}
		if (closeTag) {
			const lower = closeTag.toLowerCase();
			for (let index = stack.length - 1; index > 0; index--) {
				if (stack[index].tag === lower) {
					stack.length = index;
					break;
				}
			}
			continue;
		}
		if (openTag) {
			const tag = openTag.toLowerCase();
			const element: HtmlElement = {
				kind: 'element',
				tag,
				attrs: parseAttrs(rawAttrs ?? ''),
				children: []
			};
			current.children.push(element);
			if (!selfClose && !voidTags.has(tag)) {
				stack.push(element);
			}
		}
	}
	return root;
}

function parseAttrs(raw: string): Record<string, string> {
	const attrs: Record<string, string> = {};
	const attrPattern = /([a-zA-Z0-9:_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
	let match: RegExpExecArray | null;
	while ((match = attrPattern.exec(raw)) !== null) {
		const name = match[1].toLowerCase();
		const value = match[2] ?? match[3] ?? match[4] ?? '';
		attrs[name] = decodeEntities(value);
	}
	return attrs;
}

const namedEntities: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: '\'',
	nbsp: ' '
};

function decodeEntities(text: string): string {
	return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body: string) => {
		if (body.startsWith('#x') || body.startsWith('#X')) {
			const code = Number.parseInt(body.slice(2), 16);
			return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
		}
		if (body.startsWith('#')) {
			const code = Number.parseInt(body.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : entity;
		}
		return namedEntities[body.toLowerCase()] ?? entity;
	});
}

interface RenderContext {
	readonly inPre: boolean;
	readonly listDepth: number;
}

function renderChildren(nodes: readonly HtmlNode[], context: RenderContext): string {
	return nodes.map(node => renderNode(node, context)).join('');
}

function renderInline(nodes: readonly HtmlNode[], context: RenderContext): string {
	return renderChildren(nodes, context).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();
}

function collapseText(text: string): string {
	return text.replace(/\s+/g, ' ');
}

function rawText(nodes: readonly HtmlNode[]): string {
	let result = '';
	for (const node of nodes) {
		if (node.kind === 'text') {
			result += node.text;
		} else if (node.tag === 'br') {
			result += '\n';
		} else if (!ignoredTags.has(node.tag)) {
			result += rawText(node.children);
		}
	}
	return result;
}

function wrapCode(code: string): string {
	const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map(run => run.length));
	const fence = '`'.repeat(longest + 1);
	const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
	return `${fence}${pad}${code}${pad}${fence}`;
}

function renderNode(node: HtmlNode, context: RenderContext): string {
	if (node.kind === 'text') {
		return context.inPre ? node.text : collapseText(node.text);
	}
	if (ignoredTags.has(node.tag)) {
		return '';
	}
	switch (node.tag) {
		case 'h1':
		case 'h2':
		case 'h3':
		case 'h4':
		case 'h5':
		case 'h6': {
			const level = Number(node.tag[1]);
			const content = renderInline(node.children, context);
			return content ? `\n\n${'#'.repeat(level)} ${content}\n\n` : '';
		}
		case 'p': {
			const content = renderInline(node.children, context);
			return content ? `\n\n${content}\n\n` : '';
		}
		case 'div':
		case 'section':
		case 'article':
		case 'main':
		case 'header':
		case 'footer':
		case 'nav':
		case 'aside':
		case 'body':
		case 'html': {
			const content = renderChildren(node.children, context).trim();
			return content ? `\n\n${content}\n\n` : '';
		}
		case 'br':
			return '  \n';
		case 'hr':
			return '\n\n---\n\n';
		case 'strong':
		case 'b': {
			const content = renderInline(node.children, context);
			return content ? `**${content}**` : '';
		}
		case 'em':
		case 'i': {
			const content = renderInline(node.children, context);
			return content ? `*${content}*` : '';
		}
		case 'del':
		case 's':
		case 'strike': {
			const content = renderInline(node.children, context);
			return content ? `~~${content}~~` : '';
		}
		case 'code': {
			if (context.inPre) {
				return rawText(node.children);
			}
			const code = rawText(node.children);
			return code ? wrapCode(code) : '';
		}
		case 'pre': {
			const codeChild = node.children.find((child): child is HtmlElement => child.kind === 'element' && child.tag === 'code');
			const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(codeChild?.attrs.class ?? node.attrs.class ?? '');
			const language = langMatch ? langMatch[1] : '';
			const code = rawText(codeChild ? codeChild.children : node.children).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
			const fence = code.includes('```') ? '~~~~' : '```';
			return `\n\n${fence}${language}\n${code}\n${fence}\n\n`;
		}
		case 'a': {
			const href = (node.attrs.href ?? '').trim();
			const content = renderInline(node.children, context);
			if (!href) {
				return content;
			}
			return `[${content || href}](${href})`;
		}
		case 'img': {
			const src = (node.attrs.src ?? '').trim();
			const alt = (node.attrs.alt ?? '').trim();
			return src ? `![${alt}](${src})` : alt;
		}
		case 'blockquote': {
			const inner = renderChildren(node.children, context).trim();
			if (!inner) {
				return '';
			}
			const quoted = inner.split('\n').map(line => line ? `> ${line}` : '>').join('\n');
			return `\n\n${quoted}\n\n`;
		}
		case 'ul':
		case 'ol':
			return renderList(node, context);
		case 'table':
			return renderTable(node, context);
		default:
			return renderChildren(node.children, context);
	}
}

function renderList(list: HtmlElement, context: RenderContext): string {
	const ordered = list.tag === 'ol';
	const startAttr = Number.parseInt(list.attrs.start ?? '1', 10);
	let counter = Number.isFinite(startAttr) ? startAttr : 1;
	const indent = '  '.repeat(context.listDepth);
	const lines: string[] = [];

	for (const child of list.children) {
		if (child.kind !== 'element' || child.tag !== 'li') {
			continue;
		}
		const marker = ordered ? `${counter++}. ` : '- ';
		let checkbox = '';
		const inlineNodes: HtmlNode[] = [];
		const nestedLists: HtmlElement[] = [];

		for (const itemChild of child.children) {
			if (itemChild.kind === 'element' && itemChild.tag === 'input' && (itemChild.attrs.type ?? '').toLowerCase() === 'checkbox' && !checkbox) {
				checkbox = Object.hasOwn(itemChild.attrs, 'checked') ? '[x] ' : '[ ] ';
			} else if (itemChild.kind === 'element' && (itemChild.tag === 'ul' || itemChild.tag === 'ol')) {
				nestedLists.push(itemChild);
			} else {
				inlineNodes.push(itemChild);
			}
		}

		const text = renderInline(inlineNodes, { ...context, listDepth: context.listDepth + 1 }).replace(/\n+/g, '\n' + indent + '  ');
		lines.push(`${indent}${marker}${checkbox}${text}`.trimEnd());
		for (const nested of nestedLists) {
			const nestedText = renderList(nested, { ...context, listDepth: context.listDepth + 1 }).replace(/^\n+|\n+$/g, '');
			if (nestedText) {
				lines.push(nestedText);
			}
		}
	}

	if (!lines.length) {
		return '';
	}
	return context.listDepth === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}`;
}

function renderTable(table: HtmlElement, context: RenderContext): string {
	const rows: HtmlElement[] = [];
	const collectRows = (element: HtmlElement) => {
		for (const child of element.children) {
			if (child.kind !== 'element') {
				continue;
			}
			if (child.tag === 'tr') {
				rows.push(child);
			} else if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') {
				collectRows(child);
			}
		}
	};
	collectRows(table);
	if (!rows.length) {
		return '';
	}

	const matrix = rows.map(row =>
		row.children
			.filter((child): child is HtmlElement => child.kind === 'element' && (child.tag === 'th' || child.tag === 'td'))
			.map(cell => renderInline(cell.children, context).replace(/\|/g, '\\|').replace(/\n+/g, ' '))
	).filter(cells => cells.length > 0);

	if (!matrix.length) {
		return '';
	}
	const columnCount = Math.max(...matrix.map(cells => cells.length));
	const padRow = (cells: string[]) => {
		const padded = [...cells];
		while (padded.length < columnCount) {
			padded.push('');
		}
		return `| ${padded.join(' | ')} |`;
	};

	const header = padRow(matrix[0]);
	const separator = `| ${Array.from({ length: columnCount }, () => '---').join(' | ')} |`;
	const body = matrix.slice(1).map(padRow);
	return `\n\n${[header, separator, ...body].join('\n')}\n\n`;
}
