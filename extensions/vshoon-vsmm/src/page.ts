/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import MarkdownIt from 'markdown-it';

export const pageExtension = '.vsmm';
export const legacyPageExtension = '.vsmm.md';
export const textPageExtension = '.txt';
export type NoteFormat = 'markdown' | 'text';
export const noteLinkPrefix = '#vsmm-note/';
const noteFilePrefixPattern = /^(?<prefix>vsmm_[0-9a-f]{8}__)(?<rest>.+)$/i;
const noteUidPattern = /^[a-zA-Z0-9_-]{4,64}$/;
const compatibilityParser = new MarkdownIt({ html: true });
const blogRenderer = new MarkdownIt({ html: false });
blogRenderer.validateLink = url => !url.startsWith(noteLinkPrefix) && /^https?:\/\/[^/\\]|^mailto:[^/\\]|^#/i.test(url);
const renderImage = blogRenderer.renderer.rules.image!;
blogRenderer.renderer.rules.image = (tokens, index, options, env, renderer) => {
	const token = tokens[index];
	const url = token.attrGet('src');
	return url && /^https?:\/\//i.test(url)
		? renderImage(tokens, index, options, env, renderer)
		: blogRenderer.utils.escapeHtml(renderer.renderInlineAsText(token.children ?? [], options, env));
};

/** Compares the rendered contents before allowing a legacy note to be edited visually. */
export function equivalentMarkdown(original: string, roundTrip: string): boolean {
	const render = (source: string) => compatibilityParser.render(source.replace(/^\ufeff/, ''));
	return render(original) === render(roundTrip);
}

export function noteSuffix(name: string): string {
	return /(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i.exec(name)?.[0] ?? '';
}

export function isTextNote(name: string): boolean {
	return name.toLowerCase().endsWith(textPageExtension);
}

export function noteFormat(name: string): NoteFormat {
	return isTextNote(name) ? 'text' : 'markdown';
}

export function formatNoteFilePrefix(token: string): string {
	return `vsmm_${token.toLowerCase()}__`;
}

export function extractNoteFilePrefix(fileName: string): string {
	const match = noteFilePrefixPattern.exec(fileName);
	if (!match?.groups) {
		return '';
	}
	const rest = match.groups.rest;
	const stem = rest.slice(0, rest.length - noteSuffix(rest).length);
	return stem ? match.groups.prefix : '';
}

export function stripNoteFilePrefix(fileName: string): string {
	const prefix = extractNoteFilePrefix(fileName);
	return prefix ? fileName.slice(prefix.length) : fileName;
}

export function buildNoteFileName(prefix: string, name: string, extension: string): string {
	return `${prefix}${name}${extension}`;
}

export function noteName(name: string): string {
	const stripped = stripNoteFilePrefix(name);
	return stripped.slice(0, stripped.length - noteSuffix(stripped).length);
}

export function resolveNewNoteTarget(input: string, preferredFormat: NoteFormat = 'markdown'): { name: string; format: NoteFormat; extension: string } {
	const trimmed = input.trim();
	const suffix = noteSuffix(trimmed);
	const name = noteName(trimmed);
	const lowerSuffix = suffix.toLowerCase();
	if (lowerSuffix === textPageExtension) {
		return { name, format: 'text', extension: textPageExtension };
	}
	if (lowerSuffix === '.md' || lowerSuffix === pageExtension || lowerSuffix === legacyPageExtension) {
		return { name, format: 'markdown', extension: pageExtension };
	}
	return preferredFormat === 'text'
		? { name, format: 'text', extension: textPageExtension }
		: { name, format: 'markdown', extension: pageExtension };
}

export function resolveRenameTarget(
	input: string,
	originalSuffix: string,
	preferredFormat?: NoteFormat
): { name: string; format: NoteFormat; extension: string } {
	const trimmed = input.trim();
	const inputSuffix = noteSuffix(trimmed);
	const name = noteName(trimmed);
	const originalFormat = noteFormat(originalSuffix);
	const lowerInput = inputSuffix.toLowerCase();

	if (lowerInput === textPageExtension) {
		return { name, format: 'text', extension: textPageExtension };
	}
	if (lowerInput === '.md' || lowerInput === pageExtension || lowerInput === legacyPageExtension) {
		return {
			name,
			format: 'markdown',
			extension: originalFormat === 'markdown' && originalSuffix ? originalSuffix : pageExtension
		};
	}

	const targetFormat = preferredFormat ?? originalFormat;
	if (targetFormat === originalFormat) {
		return {
			name,
			format: originalFormat,
			extension: originalSuffix || (originalFormat === 'text' ? textPageExtension : pageExtension)
		};
	}
	return targetFormat === 'text'
		? { name, format: 'text', extension: textPageExtension }
		: { name, format: 'markdown', extension: pageExtension };
}

export function validName(name: string): boolean {
	return !!name && name.length <= 200 && !name.startsWith('.') && !name.endsWith('.')
		&& !/[<>:"/\\|?*\x00-\x1f]/.test(name)
		&& !/^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(name);
}

/** Formats the default note name as `{YYYYMMDD}_{HHmmss}.md` (or `.txt`), avoiding existing name collisions. */
export function defaultNoteName(now: Date = new Date(), existingNames?: ReadonlySet<string>, format: NoteFormat = 'markdown'): string {
	const pad = (value: number) => String(value).padStart(2, '0');
	const ext = format === 'text' ? textPageExtension : '.md';
	const base = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
	if (!existingNames) {
		return `${base}${ext}`;
	}
	const lowered = new Set([...existingNames].map(name => name.toLowerCase()));
	let candidate = base;
	let suffix = 1;
	while (lowered.has(candidate.toLowerCase())) {
		candidate = `${base}_${suffix++}`;
	}
	return `${candidate}${ext}`;
}

export function noteLinkHref(uid: string): string {
	return noteLinkPrefix + uid;
}

export function parseNoteLink(href: string): string | undefined {
	if (!href.startsWith(noteLinkPrefix)) {
		return undefined;
	}
	const uid = href.slice(noteLinkPrefix.length);
	return noteUidPattern.test(uid) ? uid : undefined;
}

export function newPage(title: string): string {
	return writeBlocks([
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: title, styles: {} }] },
		{ type: 'paragraph', content: [] }
	]);
}

export function writeBlocks(blocks: readonly object[]): string {
	return JSON.stringify({ version: 1, blocks }, undefined, '\t') + '\n';
}

export function readBlocks(text: string): object[] {
	const page = JSON.parse(text.replace(/^\ufeff/, '')) as { version?: unknown; blocks?: unknown } | null;
	if (page?.version !== 1 || !Array.isArray(page.blocks) || !page.blocks.every(block => block && typeof block === 'object' && typeof block.type === 'string')) {
		throw new Error('Invalid VSMM document');
	}
	return page.blocks;
}

interface HeadingBlockLike {
	type: string;
	props?: { level?: unknown };
	content?: unknown;
}

function inlinePlainText(content: unknown, includeImageLabels = true): string {
	if (typeof content === 'string') {
		return content;
	}
	if (!Array.isArray(content)) {
		return '';
	}
	let result = '';
	for (const item of content) {
		if (!item || typeof item !== 'object') {
			continue;
		}
		const record = item as { type?: unknown; text?: unknown; content?: unknown; props?: { caption?: string; name?: string } };
		if (record.type === 'inlineImage') {
			if (includeImageLabels) {
				result += record.props?.caption || record.props?.name || '';
			}
		} else if (record.type === 'text' && typeof record.text === 'string') {
			result += record.text;
		} else if (record.type === 'link') {
			result += inlinePlainText(record.content, includeImageLabels);
		} else if (typeof record.text === 'string') {
			result += record.text;
		} else if (record.content !== undefined) {
			result += inlinePlainText(record.content, includeImageLabels);
		}
	}
	return result;
}

interface PlainBlockLike {
	type?: unknown;
	props?: Record<string, unknown>;
	content?: unknown;
	children?: unknown;
}

function prefixTextLines(text: string, prefix: string): string {
	if (!prefix) {
		return text;
	}
	return text.split('\n').map(line => prefix + line).join('\n');
}

function prefixListLines(text: string, indent: string, marker: string): string {
	const continuation = indent + ' '.repeat(marker.length);
	const parts = text.split('\n');
	return parts.map((line, index) => (index === 0 ? indent + marker : continuation) + line).join('\n');
}

function tableContentToPlainText(content: unknown, indent: string): string {
	if (!content || typeof content !== 'object') {
		return '';
	}
	const rows = (content as { rows?: unknown }).rows;
	if (!Array.isArray(rows)) {
		return '';
	}
	const lines: string[] = [];
	for (const row of rows) {
		if (!row || typeof row !== 'object' || !Array.isArray((row as { cells?: unknown }).cells)) {
			continue;
		}
		const cells = (row as { cells: unknown[] }).cells.map(cell => {
			if (cell && typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell) {
				return inlinePlainText((cell as { content?: unknown }).content).replace(/\r?\n/g, ' ');
			}
			return inlinePlainText(cell).replace(/\r?\n/g, ' ');
		});
		lines.push(indent + cells.join('\t'));
	}
	return lines.join('\n');
}

/** Converts BlockNote blocks into readable plain text while preserving visual structure without Markdown syntax. */
export function blocksToPlainText(blocks: readonly unknown[]): string {
	const lines: string[] = [];

	const visit = (items: readonly unknown[], depth: number): void => {
		const indent = '  '.repeat(depth);
		let numberedIndex = 0;

		for (const raw of items) {
			if (!raw || typeof raw !== 'object') {
				continue;
			}
			const block = raw as PlainBlockLike;
			const type = typeof block.type === 'string' ? block.type : '';
			const props = block.props && typeof block.props === 'object' ? block.props : {};

			if (type !== 'numberedListItem') {
				numberedIndex = 0;
			}

			switch (type) {
				case 'heading':
				case 'toggleListItem':
				case 'quote': {
					const text = inlinePlainText(block.content);
					lines.push(text ? prefixTextLines(text, indent) : '');
					break;
				}
				case 'paragraph': {
					const text = inlinePlainText(block.content);
					lines.push(text ? prefixTextLines(text, indent) : '');
					break;
				}
				case 'bulletListItem': {
					const text = inlinePlainText(block.content);
					lines.push(prefixListLines(text, indent, '• '));
					break;
				}
				case 'numberedListItem': {
					const explicitStart = typeof props.start === 'number' && Number.isFinite(props.start) ? props.start : undefined;
					if (numberedIndex === 0) {
						numberedIndex = explicitStart ?? 1;
					} else {
						numberedIndex++;
					}
					const text = inlinePlainText(block.content);
					lines.push(prefixListLines(text, indent, `${numberedIndex}. `));
					break;
				}
				case 'checkListItem': {
					const marker = props.checked === true ? '[x] ' : '[ ] ';
					const text = inlinePlainText(block.content);
					lines.push(prefixListLines(text, indent, marker));
					break;
				}
				case 'codeBlock': {
					const code = inlinePlainText(block.content);
					lines.push(prefixTextLines(code, indent));
					break;
				}
				case 'table': {
					const rendered = tableContentToPlainText(block.content, indent);
					if (rendered) {
						lines.push(rendered);
					}
					break;
				}
				case 'divider':
				case 'pageBreak': {
					lines.push('');
					break;
				}
				case 'image':
				case 'file':
				case 'video':
				case 'audio': {
					const caption = typeof props.caption === 'string' && props.caption.trim()
						? props.caption.trim()
						: (typeof props.name === 'string' && props.name.trim() ? props.name.trim() : '');
					if (caption) {
						lines.push(indent + caption);
					}
					break;
				}
				default: {
					const text = inlinePlainText(block.content);
					if (text) {
						lines.push(prefixTextLines(text, indent));
					}
					break;
				}
			}

			if (Array.isArray(block.children) && block.children.length > 0) {
				visit(block.children, depth + 1);
			}
		}
	};

	visit(blocks, 0);
	return lines.join('\n');
}

function markdownInlineToPlainText(children: readonly { type: string; content: string }[] | null | undefined): string {
	if (!children) {
		return '';
	}
	let result = '';
	for (const token of children) {
		switch (token.type) {
			case 'text':
			case 'code_inline':
			case 'image':
				result += token.content;
				break;
			case 'softbreak':
			case 'hardbreak':
				result += '\n';
				break;
		}
	}
	return result;
}

/** Converts legacy Markdown note content into readable plain text preserving lists, code blocks, and tables. */
export function markdownToPlainText(markdown: string): string {
	const clean = markdown.replace(/^\ufeff/, '');
	if (!clean.trim()) {
		return '';
	}
	const tokens = compatibilityParser.parse(clean, {});
	const lines: string[] = [];
	const listStack: Array<{ ordered: boolean; index: number }> = [];
	let pendingListPrefix: string | undefined;
	let inTable = false;
	let currentRow: string[] | undefined;

	for (let i = 0; i < tokens.length; i++) {
		const token = tokens[i];
		switch (token.type) {
			case 'bullet_list_open':
				listStack.push({ ordered: false, index: 0 });
				break;
			case 'ordered_list_open': {
				const startAttr = Number.parseInt(token.attrGet('start') ?? '1', 10);
				listStack.push({ ordered: true, index: Number.isFinite(startAttr) ? startAttr : 1 });
				break;
			}
			case 'bullet_list_close':
			case 'ordered_list_close':
				listStack.pop();
				break;
			case 'list_item_open': {
				const top = listStack[listStack.length - 1];
				const indent = '  '.repeat(Math.max(0, listStack.length - 1));
				if (top?.ordered) {
					pendingListPrefix = `${indent}${top.index++}. `;
				} else {
					pendingListPrefix = `${indent}• `;
				}
				break;
			}
			case 'list_item_close':
				pendingListPrefix = undefined;
				break;
			case 'table_open':
				inTable = true;
				break;
			case 'table_close':
				inTable = false;
				break;
			case 'tr_open':
				currentRow = [];
				break;
			case 'tr_close':
				if (currentRow) {
					lines.push(currentRow.join('\t'));
					currentRow = undefined;
				}
				break;
			case 'fence':
			case 'code_block': {
				const code = token.content.replace(/\r?\n$/, '');
				lines.push(code);
				break;
			}
			case 'inline': {
				let text = markdownInlineToPlainText(token.children);
				if (inTable && currentRow) {
					currentRow.push(text.replace(/\r?\n/g, ' ').trim());
					break;
				}
				if (pendingListPrefix !== undefined) {
					const taskMatch = /^\[([ xX])\]\s*/.exec(text);
					if (taskMatch && pendingListPrefix.trimEnd().endsWith('•')) {
						const indent = pendingListPrefix.slice(0, pendingListPrefix.length - 2);
						const checked = taskMatch[1].toLowerCase() === 'x';
						text = text.slice(taskMatch[0].length);
						lines.push(prefixListLines(text, indent, checked ? '[x] ' : '[ ] '));
					} else {
						const indentLen = pendingListPrefix.length - pendingListPrefix.trimStart().length;
						const indent = pendingListPrefix.slice(0, indentLen);
						const marker = pendingListPrefix.slice(indentLen);
						lines.push(prefixListLines(text, indent, marker));
					}
					pendingListPrefix = undefined;
				} else {
					lines.push(text);
				}
				break;
			}
			case 'hr':
				lines.push('');
				break;
		}
	}

	return lines.join('\n').replace(/\n+$/, '');
}

/** Converts a VSMM note (BlockNote JSON or Markdown) into plain text for `.txt` format conversion. */
export function noteContentToPlainText(text: string, suffix: string): string {
	const lower = suffix.toLowerCase();
	if (lower === textPageExtension) {
		return text;
	}
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	let plain: string;
	if (lower === pageExtension) {
		try {
			plain = blocksToPlainText(readBlocks(text)).replace(/\n+$/, '');
		} catch {
			return text;
		}
	} else {
		plain = markdownToPlainText(text);
	}
	if (!plain) {
		return '';
	}
	return (eol === '\r\n' ? plain.replace(/\n/g, '\r\n') : plain) + eol;
}

/** Converts plain text content into a VSMM BlockNote JSON document (`.vsmm`). */
export function plainTextToBlocksDocument(text: string, title: string): string {
	const clean = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	if (!clean.trim()) {
		return newPage(title);
	}
	const lines = clean.replace(/\n$/, '').split('\n');
	const trimmedTitle = title.trim();
	const firstMatchesTitle = !!trimmedTitle && lines[0].trim() === trimmedTitle;
	const bodyLines = firstMatchesTitle ? lines.slice(1) : lines;
	const blocks: object[] = [
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: trimmedTitle || lines[0], styles: {} }] }
	];
	if (bodyLines.length === 0) {
		blocks.push({ type: 'paragraph', content: [] });
	} else {
		for (const line of bodyLines) {
			blocks.push({
				type: 'paragraph',
				content: line ? [{ type: 'text', text: line, styles: {} }] : []
			});
		}
	}
	return writeBlocks(blocks);
}

function isLeadingHeadingBlock(block: HeadingBlockLike | undefined): block is HeadingBlockLike {
	if (!block || block.type !== 'heading') {
		return false;
	}
	const level = block.props?.level;
	return level === undefined || (typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= 6);
}

/** Extracts the leading heading text (H1-H6) from a VSMM BlockNote or legacy Markdown document. */
export function extractHeadingTitle(text: string, legacy: boolean): string | undefined {
	const clean = text.replace(/^\ufeff/, '');
	if (legacy) {
		for (const line of clean.split(/\r?\n/)) {
			const trimmed = line.trim();
			if (!trimmed) {
				continue;
			}
			const match = /^#{1,6}[ \t]+(?<title>.+?)(?:[ \t]+#+)?$/.exec(trimmed);
			return match?.groups?.title.trim() || undefined;
		}
		return undefined;
	}
	try {
		const blocks = readBlocks(clean) as HeadingBlockLike[];
		const first = blocks[0];
		if (!isLeadingHeadingBlock(first)) {
			return undefined;
		}
		const heading = inlinePlainText(first.content, false).trim();
		return heading || undefined;
	} catch {
		return undefined;
	}
}

/** Converts a heading string into a safe cross-platform note filename stem, or undefined if unusable. */
export function sanitizeHeadingFileName(heading: string): string | undefined {
	const collapsed = heading
		.replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.replace(/^\.+|\.+$/g, '')
		.trim();
	const stem = noteName(collapsed).slice(0, 200).trim().replace(/\.+$/, '').trim();
	return validName(stem) ? stem : undefined;
}

/** Prepends a leading H1 heading when a VSMM document does not start with a heading (H1-H6), returning undefined if already present. */
export function ensureHeadingTitle(text: string, fallbackTitle: string, legacy: boolean): string | undefined {
	const title = fallbackTitle.trim();
	if (!title) {
		return undefined;
	}
	const hasBom = text.startsWith('\ufeff');
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const clean = hasBom ? text.slice(1) : text;

	if (legacy) {
		if (extractHeadingTitle(clean, true)) {
			return undefined;
		}
		const body = clean.trim() ? `# ${title}${eol}${eol}${clean.replace(/^(?:\r?\n)+/, '')}` : `# ${title}${eol}${eol}`;
		return (hasBom ? '\ufeff' : '') + body;
	}

	try {
		const blocks = readBlocks(clean) as HeadingBlockLike[];
		const first = blocks[0];
		if (isLeadingHeadingBlock(first)) {
			return undefined;
		}
		const headingBlock: HeadingBlockLike = {
			type: 'heading',
			props: { level: 1 },
			content: [{ type: 'text', text: title, styles: {} }]
		};
		const nextBlocks = blocks.length
			? [headingBlock, ...blocks]
			: [headingBlock, { type: 'paragraph', content: [] }];
		const serialized = writeBlocks(nextBlocks);
		return (hasBom ? '\ufeff' : '') + (eol === '\r\n' ? serialized.replace(/\n/g, '\r\n') : serialized);
	} catch {
		return undefined;
	}
}

/** Updates the leading heading (H1-H6) in a VSMM document to match a renamed filename while preserving its level, creating an H1 if missing. */
export function replaceHeadingTitle(text: string, title: string, legacy: boolean): string | undefined {
	const hasBom = text.startsWith('\ufeff');
	const eol = text.includes('\r\n') ? '\r\n' : '\n';
	const clean = hasBom ? text.slice(1) : text;

	if (legacy) {
		const lines = clean.split(/\r?\n/);
		const index = lines.findIndex(line => line.trim().length > 0);
		if (index === -1) {
			return (hasBom ? '\ufeff' : '') + `# ${title}${eol}${eol}`;
		}
		const match = /^(?<indent>[ \t]*)(?<hashes>#{1,6})[ \t]+(?<title>.+?)(?:[ \t]+#+)?[ \t]*$/.exec(lines[index]);
		if (!match?.groups) {
			return ensureHeadingTitle(text, title, true);
		}
		if (match.groups.title.trim() === title) {
			return undefined;
		}
		lines[index] = `${match.groups.indent}${match.groups.hashes} ${title}`;
		return (hasBom ? '\ufeff' : '') + lines.join(eol);
	}

	try {
		const blocks = readBlocks(clean) as HeadingBlockLike[];
		const first = blocks[0];
		if (!isLeadingHeadingBlock(first)) {
			return ensureHeadingTitle(text, title, false);
		}
		if (inlinePlainText(first.content, false).trim() === title) {
			return undefined;
		}
		const images = Array.isArray(first.content) ? first.content.filter(item => item?.type === 'inlineImage') : [];
		const updated = blocks.map((block, index) => index === 0
			? { ...block, content: [{ type: 'text', text: title, styles: {} }, ...images] }
			: block
		);
		const serialized = writeBlocks(updated);
		return (hasBom ? '\ufeff' : '') + (eol === '\r\n' ? serialized.replace(/\n/g, '\r\n') : serialized);
	} catch {
		return undefined;
	}
}

/** Returns the smallest single text edit that does not split a CRLF. */
export function textChange(before: string, after: string): { start: number; end: number; text: string } {
	let start = 0;
	let end = before.length;
	let afterEnd = after.length;
	while (start < end && start < afterEnd && before[start] === after[start]) {
		start++;
	}
	while (end > start && afterEnd > start && before[end - 1] === after[afterEnd - 1]) {
		end--;
		afterEnd--;
	}
	if (before[start - 1] === '\r' && before[start] === '\n') {
		start--;
	}
	if (before[end - 1] === '\r' && before[end] === '\n') {
		end++;
		afterEnd++;
	}
	return { start, end, text: after.slice(start, afterEnd) };
}

/** Produces the payload expected by HAMAa's draft creation endpoint. */
export function blogDraft(markdown: string, fallbackTitle: string): { title: string; content: string; published: false } {
	const env = {};
	const tokens = blogRenderer.parse(markdown.replace(/^\ufeff/, ''), env);
	const heading = tokens.findIndex(token => token.type === 'heading_open' && token.tag === 'h1' && token.level === 0);
	const title = heading === -1 ? fallbackTitle : tokens[heading + 1].children?.map(token => {
		return token.type === 'text' || token.type === 'code_inline' || token.type === 'image' ? token.content : '';
	}).join('').trim() || fallbackTitle;
	if (heading === 0) {
		tokens.splice(0, 3);
	}
	// HAMAa requires nonempty HTML even for a note containing only its title.
	const content = blogRenderer.renderer.render(tokens, blogRenderer.options, env).trim() || '<p></p>';
	return { title, content, published: false };
}
