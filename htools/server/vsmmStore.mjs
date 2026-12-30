import { createHash, randomBytes } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import MarkdownIt from 'markdown-it';

export const PAGE_EXTENSION = '.vsmm';
export const LEGACY_PAGE_EXTENSION = '.vsmm.md';
export const TEXT_PAGE_EXTENSION = '.txt';
export const META_FILE_NAME = '.vsmm-meta.json';
const REMINDERS_FILE_NAME = '.vsmm-reminders.json';
const REMINDER_LINK = '#vsmm-reminder';
const REMINDER_SNOOZE_MS = 60 * 60 * 1000;

const NOTE_FILE_PREFIX_RE = /^(?<prefix>vsmm_[0-9a-f]{8}__)(?<rest>.+)$/i;
const NOTE_SUFFIX_RE = /(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i;
const mdParser = new MarkdownIt({ html: true });

export function noteSuffix(name) {
	return NOTE_SUFFIX_RE.exec(name)?.[0] ?? '';
}

export function isTextNote(name) {
	return name.toLowerCase().endsWith(TEXT_PAGE_EXTENSION);
}

export function noteFormat(name) {
	return isTextNote(name) ? 'text' : 'markdown';
}

export function formatNoteFilePrefix(token) {
	return `vsmm_${token.toLowerCase()}__`;
}

export function extractNoteFilePrefix(fileName) {
	const match = NOTE_FILE_PREFIX_RE.exec(fileName);
	if (!match?.groups) {
		return '';
	}
	const rest = match.groups.rest;
	const stem = rest.slice(0, rest.length - noteSuffix(rest).length);
	return stem ? match.groups.prefix : '';
}

export function stripNoteFilePrefix(fileName) {
	const prefix = extractNoteFilePrefix(fileName);
	return prefix ? fileName.slice(prefix.length) : fileName;
}

export function noteName(name) {
	const stripped = stripNoteFilePrefix(name);
	return stripped.slice(0, stripped.length - noteSuffix(stripped).length);
}

export function displayName(id) {
	const slash = id.lastIndexOf('/');
	const base = slash === -1 ? id : id.slice(slash + 1);
	return noteName(base);
}

export function validName(name) {
	return !!name && name.length <= 200 && !name.startsWith('.') && !name.endsWith('.')
		&& !/[<>:"/\\|?*\x00-\x1f]/.test(name)
		&& !/^(?:con|prn|aux|nul|(?:com|lpt)[1-9¹²³]) *(?:\.|$)/i.test(name);
}

export function generateUid() {
	return randomBytes(6).toString('base64url');
}

export function generateFilePrefix() {
	return formatNoteFilePrefix(randomBytes(4).toString('hex'));
}

function classifyChar(code) {
	if (code >= 0x30 && code <= 0x39) return 0;
	if ((code >= 0x41 && code <= 0x5A) || (code >= 0x61 && code <= 0x7A)) return 1;
	if ((code >= 0xAC00 && code <= 0xD7A3) || (code >= 0x1100 && code <= 0x11FF) || (code >= 0x3130 && code <= 0x318F)) return 2;
	return 3;
}

function tokenizeNoteName(input) {
	const tokens = [];
	if (!input) return tokens;
	let start = 0;
	let kind = classifyChar(input.charCodeAt(0));
	for (let i = 1; i < input.length; i++) {
		const nextKind = classifyChar(input.charCodeAt(i));
		if (nextKind !== kind) {
			tokens.push({ kind, value: input.slice(start, i) });
			start = i;
			kind = nextKind;
		}
	}
	tokens.push({ kind, value: input.slice(start) });
	return tokens;
}

export function compareNoteNames(a, b) {
	if (a === b) return 0;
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
		if (tokA.kind === 0) {
			const numA = BigInt(tokA.value);
			const numB = BigInt(tokB.value);
			diff = numA < numB ? -1 : numA > numB ? 1 : tokA.value.length - tokB.value.length;
		} else if (tokA.kind === 1) {
			const lowerA = tokA.value.toLowerCase();
			const lowerB = tokB.value.toLowerCase();
			diff = lowerA < lowerB ? -1 : lowerA > lowerB ? 1 : (tokA.value < tokB.value ? -1 : tokA.value > tokB.value ? 1 : 0);
		} else {
			diff = tokA.value.localeCompare(tokB.value, 'ko');
		}
		if (diff !== 0) return diff;
	}
	return tokensA.length - tokensB.length || a.localeCompare(b, 'ko');
}

export function emptyMeta() {
	return { version: 1, notes: {}, favorites: [] };
}

export function parseMeta(raw) {
	if (!raw) return emptyMeta();
	try {
		const parsed = JSON.parse(raw.replace(/^\ufeff/, ''));
		if (!parsed || parsed.version !== 1 || !parsed.notes || typeof parsed.notes !== 'object') {
			return emptyMeta();
		}
		const notes = {};
		for (const [id, entry] of Object.entries(parsed.notes)) {
			if (!id || !entry || typeof entry !== 'object') continue;
			const uid = typeof entry.uid === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(entry.uid) ? entry.uid : '';
			if (!uid) continue;
			const parent = typeof entry.parent === 'string' && entry.parent && entry.parent !== id ? entry.parent : null;
			const order = typeof entry.order === 'number' && Number.isFinite(entry.order) ? entry.order : 0;
			notes[id] = { uid, parent, order };
		}
		const favorites = Array.isArray(parsed.favorites)
			? parsed.favorites.filter(id => typeof id === 'string' && !!id)
			: [];
		return { version: 1, notes, favorites };
	} catch {
		return emptyMeta();
	}
}

export function serializeMeta(meta) {
	return JSON.stringify(meta, undefined, '\t') + '\n';
}

export function writeBlocks(blocks) {
	return JSON.stringify({ version: 1, blocks }, undefined, '\t') + '\n';
}

export function readBlocks(text) {
	const page = JSON.parse(text.replace(/^\ufeff/, ''));
	if (page?.version !== 1 || !Array.isArray(page.blocks)) {
		throw new Error('유효하지 않은 VSMM 문서입니다.');
	}
	return page.blocks;
}

export function newPage(title) {
	return writeBlocks([
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: title, styles: {} }] },
		{ type: 'paragraph', content: [] }
	]);
}

/** Returns the text written next to a reminder, or an empty string when the reminder is not in the blocks. */
function reminderText(blocks, reminderId) {
	const href = reminderId === 'legacy' ? REMINDER_LINK : `${REMINDER_LINK}/${reminderId}`;
	const isReminder = item => item?.type === 'link' && item.href === href;
	for (const block of blocks) {
		if (Array.isArray(block?.content) && block.content.some(isReminder)) {
			return inlinePlainText(block.content.filter(item => !isReminder(item))).trim();
		}
		const nested = Array.isArray(block?.children) ? reminderText(block.children, reminderId) : '';
		if (nested) {
			return nested;
		}
	}
	return '';
}

/** Returns when a stored reminder should notify next, or null when nothing is pending. */
function nextNotificationTime([, dueAt, , completed, snoozedUntil]) {
	return completed ? snoozedUntil : dueAt;
}

function inlinePlainText(content) {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	let out = '';
	for (const item of content) {
		if (!item || typeof item !== 'object') continue;
		if (item.type === 'inlineImage') {
			out += item.props?.caption || item.props?.name || '';
		} else if (item.type === 'text' && typeof item.text === 'string') {
			out += item.text;
		} else if (item.type === 'link') {
			out += inlinePlainText(item.content);
		} else if (typeof item.text === 'string') {
			out += item.text;
		} else if (item.content !== undefined) {
			out += inlinePlainText(item.content);
		}
	}
	return out;
}

function inlineToMarkdown(content) {
	if (typeof content === 'string') return content;
	if (!Array.isArray(content)) return '';
	let out = '';
	for (const item of content) {
		if (!item || typeof item !== 'object') continue;
		if (item.type === 'inlineImage') {
			const { caption, name, url } = item.props || {};
			const alt = String(caption || name || '').replace(/[\[\]\\]/g, '\\$&').replace(/[\r\n]+/g, ' ');
			out += typeof url === 'string' && /^(?:\.vsmm-assets\/[a-f0-9]{64}\.(?:png|jpeg|gif|webp)|https:\/\/[^\s<>\\]+)$/.test(url)
				? `![${alt}](${url.replaceAll('(', '%28').replaceAll(')', '%29')})` : alt;
		} else if (item.type === 'link') {
			const label = inlineToMarkdown(item.content) || item.href || '';
			out += `[${label}](${item.href || ''})`;
		} else if (item.type === 'text' && typeof item.text === 'string') {
			let text = item.text;
			const styles = item.styles || {};
			if (styles.code) text = `\`${text}\``;
			if (styles.bold) text = `**${text}**`;
			if (styles.italic) text = `*${text}*`;
			if (styles.strike) text = `~~${text}~~`;
			out += text;
		} else if (typeof item.text === 'string') {
			out += item.text;
		}
	}
	return out;
}

/**
 * Converts BlockNote `.vsmm` JSON into editable Markdown for the cross-platform web/mobile editor.
 */
export function blocksToMarkdown(blocks) {
	const lines = [];
	const visit = (items, depth) => {
		const indent = '  '.repeat(depth);
		let num = 0;
		for (const raw of items) {
			if (!raw || typeof raw !== 'object') continue;
			const type = raw.type || 'paragraph';
			const props = raw.props || {};
			if (type !== 'numberedListItem') num = 0;
			if (type === 'heading') {
				const level = Math.min(6, Math.max(1, Number(props.level) || 1));
				lines.push(`${'#'.repeat(level)} ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'bulletListItem') {
				lines.push(`${indent}- ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'numberedListItem') {
				num = num === 0 ? (Number(props.start) || 1) : num + 1;
				lines.push(`${indent}${num}. ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'checkListItem') {
				lines.push(`${indent}- [${props.checked ? 'x' : ' '}] ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'quote') {
				lines.push(`${indent}> ${inlineToMarkdown(raw.content)}`);
			} else if (type === 'codeBlock') {
				const lang = typeof props.language === 'string' ? props.language : '';
				lines.push(`\`\`\`${lang}\n${inlinePlainText(raw.content)}\n\`\`\``);
			} else if (type === 'divider') {
				lines.push('---');
			} else if (type === 'table' && raw.content && Array.isArray(raw.content.rows)) {
				const rows = raw.content.rows;
				rows.forEach((row, idx) => {
					const cells = (row.cells || []).map(cell => {
						const cellContent = cell && typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell ? cell.content : cell;
						return inlineToMarkdown(cellContent).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
					});
					lines.push(`| ${cells.join(' | ')} |`);
					if (idx === 0) {
						lines.push(`| ${cells.map(() => '---').join(' | ')} |`);
					}
				});
			} else {
				lines.push(`${indent}${inlineToMarkdown(raw.content)}`);
			}
			if (Array.isArray(raw.children) && raw.children.length > 0) {
				visit(raw.children, depth + 1);
			}
		}
	};
	visit(blocks, 0);
	return lines.join('\n') + '\n';
}

function parseInlineMarkdown(text) {
	if (!text) return [];
	const items = [];
	const pattern = /(\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|\*([^*]+)\*|~~([^~]+)~~)/g;
	let lastIndex = 0;
	let match;
	while ((match = pattern.exec(text)) !== null) {
		if (match.index > lastIndex) {
			items.push({ type: 'text', text: text.slice(lastIndex, match.index), styles: {} });
		}
		if (match[2] !== undefined && match[3] !== undefined) {
			items.push({ type: 'link', href: match[3], content: [{ type: 'text', text: match[2], styles: {} }] });
		} else if (match[4] !== undefined) {
			items.push({ type: 'text', text: match[4], styles: { code: true } });
		} else if (match[5] !== undefined) {
			items.push({ type: 'text', text: match[5], styles: { bold: true } });
		} else if (match[6] !== undefined) {
			items.push({ type: 'text', text: match[6], styles: { italic: true } });
		} else if (match[7] !== undefined) {
			items.push({ type: 'text', text: match[7], styles: { strike: true } });
		}
		lastIndex = pattern.lastIndex;
	}
	if (lastIndex < text.length) {
		items.push({ type: 'text', text: text.slice(lastIndex), styles: {} });
	}
	return items;
}

/**
 * Converts Markdown written in Htools web/mobile editor back to BlockNote `.vsmm` JSON
 * so vs Hoon VSMM BlockNote editor opens it cleanly.
 */
export function markdownToBlocksDocument(markdown, fallbackTitle = '') {
	const clean = markdown.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	const lines = clean.split('\n');
	const blocks = [];
	let i = 0;
	while (i < lines.length) {
		const line = lines[i];
		const fenceMatch = /^```([^\s`]*)\s*$/.exec(line);
		if (fenceMatch) {
			const lang = fenceMatch[1] || 'text';
			const codeLines = [];
			i++;
			while (i < lines.length && !/^```\s*$/.test(lines[i])) {
				codeLines.push(lines[i]);
				i++;
			}
			if (i < lines.length) i++;
			blocks.push({
				type: 'codeBlock',
				props: { language: lang },
				content: codeLines.length ? [{ type: 'text', text: codeLines.join('\n'), styles: {} }] : []
			});
			continue;
		}
		const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
		if (headingMatch) {
			blocks.push({
				type: 'heading',
				props: { level: headingMatch[1].length },
				content: parseInlineMarkdown(headingMatch[2])
			});
			i++;
			continue;
		}
		const checkMatch = /^\s*[-*]\s+\[([ xX])\]\s*(.*)$/.exec(line);
		if (checkMatch) {
			blocks.push({
				type: 'checkListItem',
				props: { checked: checkMatch[1].toLowerCase() === 'x' },
				content: parseInlineMarkdown(checkMatch[2])
			});
			i++;
			continue;
		}
		const bulletMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
		if (bulletMatch) {
			blocks.push({
				type: 'bulletListItem',
				content: parseInlineMarkdown(bulletMatch[1])
			});
			i++;
			continue;
		}
		const numMatch = /^\s*(\d+)\.\s+(.*)$/.exec(line);
		if (numMatch) {
			blocks.push({
				type: 'numberedListItem',
				props: { start: Number.parseInt(numMatch[1], 10) || 1 },
				content: parseInlineMarkdown(numMatch[2])
			});
			i++;
			continue;
		}
		const quoteMatch = /^\s*>\s?(.*)$/.exec(line);
		if (quoteMatch) {
			blocks.push({
				type: 'quote',
				content: parseInlineMarkdown(quoteMatch[1])
			});
			i++;
			continue;
		}
		if (/^\s*(?:---|\*\*\*|___)\s*$/.test(line)) {
			blocks.push({ type: 'divider' });
			i++;
			continue;
		}
		if (line.trim() === '' && i === lines.length - 1 && blocks.length > 0) {
			i++;
			continue;
		}
		blocks.push({
			type: 'paragraph',
			content: parseInlineMarkdown(line)
		});
		i++;
	}

	if (blocks.length === 0) {
		return newPage(fallbackTitle || '메모');
	}
	return writeBlocks(blocks);
}

export function blocksToPlainText(blocks) {
	const lines = [];
	const visit = (items, depth) => {
		const indent = '  '.repeat(depth);
		let num = 0;
		for (const raw of items) {
			if (!raw || typeof raw !== 'object') continue;
			const type = raw.type || '';
			const props = raw.props || {};
			if (type !== 'numberedListItem') num = 0;
			if (type === 'bulletListItem') {
				lines.push(`${indent}• ${inlinePlainText(raw.content)}`);
			} else if (type === 'numberedListItem') {
				num = num === 0 ? (Number(props.start) || 1) : num + 1;
				lines.push(`${indent}${num}. ${inlinePlainText(raw.content)}`);
			} else if (type === 'checkListItem') {
				lines.push(`${indent}${props.checked ? '[x] ' : '[ ] '}${inlinePlainText(raw.content)}`);
			} else if (type === 'divider') {
				lines.push(`${indent}---`);
			} else if (type === 'table' && raw.content && Array.isArray(raw.content.rows)) {
				for (const row of raw.content.rows) {
					const cells = (row.cells || []).map(cell => {
						const cellContent = cell && typeof cell === 'object' && !Array.isArray(cell) && 'content' in cell ? cell.content : cell;
						return inlinePlainText(cellContent).replace(/\r?\n/g, ' ');
					});
					lines.push(`${indent}${cells.join('\t')}`);
				}
			} else {
				lines.push(`${indent}${inlinePlainText(raw.content)}`);
			}
			if (Array.isArray(raw.children) && raw.children.length > 0) {
				visit(raw.children, depth + 1);
			}
		}
	};
	visit(blocks, 0);
	return lines.join('\n').replace(/\n+$/, '');
}

export function noteContentToPlainText(text, suffix) {
	const lower = suffix.toLowerCase();
	if (lower === TEXT_PAGE_EXTENSION) return text;
	if (lower === PAGE_EXTENSION) {
		try {
			const plain = blocksToPlainText(readBlocks(text));
			return plain ? plain + '\n' : '';
		} catch {
			return text;
		}
	}
	return text;
}

export function plainTextToBlocksDocument(text, title) {
	const clean = text.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
	if (!clean.trim()) return newPage(title);
	const lines = clean.replace(/\n$/, '').split('\n');
	const trimmedTitle = title.trim();
	const bodyLines = trimmedTitle && lines[0].trim() === trimmedTitle ? lines.slice(1) : lines;
	const blocks = [
		{ type: 'heading', props: { level: 1 }, content: [{ type: 'text', text: trimmedTitle || lines[0], styles: {} }] }
	];
	if (bodyLines.length === 0) {
		blocks.push({ type: 'paragraph', content: [] });
	} else {
		for (const line of bodyLines) {
			blocks.push({ type: 'paragraph', content: line ? [{ type: 'text', text: line, styles: {} }] : [] });
		}
	}
	return writeBlocks(blocks);
}

export function renderMarkdownHtml(markdown) {
	return mdParser.render(markdown || '');
}

function sha256(text) {
	return createHash('sha256').update(text, 'utf8').digest('hex');
}

function reconcileMeta(meta, discoveredPaths) {
	const present = new Set(discoveredPaths);
	const oldNotes = meta.notes;
	const nextNotes = {};
	const usedUids = new Set();
	let changed = false;

	const resolveParent = id => {
		const visited = new Set([id]);
		let current = oldNotes[id]?.parent ?? null;
		while (current) {
			if (visited.has(current)) return null;
			visited.add(current);
			if (present.has(current)) return current;
			current = oldNotes[current]?.parent ?? null;
		}
		return null;
	};

	const sorted = [...present].sort((a, b) => compareNoteNames(displayName(a), displayName(b)) || a.localeCompare(b));
	let nextOrder = 0;
	for (const id of sorted) {
		const existing = oldNotes[id];
		if (existing && existing.parent === null && existing.order >= nextOrder) {
			nextOrder = existing.order + 1;
		}
	}

	const uniqueUid = () => {
		let candidate = generateUid();
		while (usedUids.has(candidate)) candidate = generateUid();
		return candidate;
	};

	for (const id of sorted) {
		const existing = oldNotes[id];
		if (existing) {
			const parent = resolveParent(id);
			let uid = existing.uid;
			if (!uid || usedUids.has(uid)) {
				uid = uniqueUid();
				changed = true;
			}
			usedUids.add(uid);
			if (parent !== existing.parent) changed = true;
			nextNotes[id] = { uid, parent, order: existing.order };
		} else {
			const uid = uniqueUid();
			usedUids.add(uid);
			nextNotes[id] = { uid, parent: null, order: nextOrder++ };
			changed = true;
		}
	}

	if (Object.keys(oldNotes).length !== Object.keys(nextNotes).length) {
		changed = true;
	}

	for (const id of Object.keys(nextNotes)) {
		const seen = new Set([id]);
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

	const seenFav = new Set();
	const nextFavorites = [];
	for (const id of meta.favorites) {
		if (present.has(id) && !seenFav.has(id)) {
			seenFav.add(id);
			nextFavorites.push(id);
		}
	}
	if (nextFavorites.length !== meta.favorites.length || nextFavorites.some((id, idx) => meta.favorites[idx] !== id)) {
		changed = true;
	}

	return { meta: { version: 1, notes: nextNotes, favorites: nextFavorites }, changed };
}

function noteBreadcrumb(meta, id) {
	const parts = [];
	const seen = new Set([id]);
	let current = meta.notes[id]?.parent ?? null;
	while (current && !seen.has(current) && meta.notes[current]) {
		seen.add(current);
		parts.unshift(displayName(current));
		current = meta.notes[current].parent;
	}
	return parts.join(' / ');
}

function buildTree(meta, timestamps, sort = { by: 'name', direction: 'asc' }) {
	const pinned = new Set(meta.favorites);
	const childrenByParent = new Map();
	for (const [id, entry] of Object.entries(meta.notes)) {
		const key = entry.parent && meta.notes[entry.parent] ? entry.parent : null;
		const bucket = childrenByParent.get(key) || [];
		bucket.push(id);
		childrenByParent.set(key, bucket);
	}

	const dir = sort.direction === 'desc' ? -1 : 1;
	const compareIds = (a, b) => {
		let primary = 0;
		if (sort.by === 'created') {
			primary = ((timestamps.get(a)?.createdAt ?? 0) - (timestamps.get(b)?.createdAt ?? 0)) * dir;
		} else if (sort.by === 'modified') {
			primary = ((timestamps.get(a)?.modifiedAt ?? 0) - (timestamps.get(b)?.modifiedAt ?? 0)) * dir;
		} else {
			primary = compareNoteNames(displayName(a), displayName(b)) * dir;
		}
		return primary || compareNoteNames(displayName(a), displayName(b)) || a.localeCompare(b);
	};

	const build = (parentId, ancestors) => {
		const ids = [...(childrenByParent.get(parentId) || [])].sort(compareIds);
		return ids.map(id => {
			const entry = meta.notes[id];
			const ts = timestamps.get(id);
			const nextAncestors = new Set(ancestors);
			nextAncestors.add(id);
			const children = ancestors.has(id) ? [] : build(id, nextAncestors);
			return {
				id,
				uid: entry.uid,
				name: displayName(id),
				format: noteFormat(id),
				parent: parentId,
				pinned: pinned.has(id),
				hasChildren: children.length > 0,
				createdAt: ts?.createdAt ?? 0,
				modifiedAt: ts?.modifiedAt ?? 0,
				children
			};
		});
	};

	const notes = build(null, new Set());
	const favorites = [...meta.favorites]
		.filter(id => !!meta.notes[id])
		.map(id => ({
			id,
			uid: meta.notes[id].uid,
			name: displayName(id),
			format: noteFormat(id),
			breadcrumb: noteBreadcrumb(meta, id)
		}));
	return { notes, favorites };
}

function hasSiblingWithName(meta, parentId, name, format, excludeId) {
	const normalizedParent = parentId && meta.notes[parentId] ? parentId : null;
	const needle = name.trim().toLowerCase();
	for (const [id, entry] of Object.entries(meta.notes)) {
		if (id === excludeId) continue;
		const entryParent = entry.parent && meta.notes[entry.parent] ? entry.parent : null;
		if (entryParent === normalizedParent && noteFormat(id) === format && displayName(id).toLowerCase() === needle) {
			return true;
		}
	}
	return false;
}

function isDescendant(meta, candidateId, ancestorId) {
	const seen = new Set();
	let current = candidateId;
	while (current && !seen.has(current)) {
		if (current === ancestorId) return true;
		seen.add(current);
		current = meta.notes[current]?.parent ?? null;
	}
	return false;
}

function collectSubtreeIds(meta, rootId) {
	if (!meta.notes[rootId]) return [];
	const out = [];
	const seen = new Set();
	const visit = id => {
		if (seen.has(id)) return;
		seen.add(id);
		for (const [childId, entry] of Object.entries(meta.notes)) {
			if (entry.parent === id) visit(childId);
		}
		out.push(id);
	};
	visit(rootId);
	return out;
}

/**
 * VSMM Blob Store — stores notes in the configured `blobDir` using the exact same file format
 * and `.vsmm-meta.json` hierarchy as vs Hoon's VSMM extension so both stay 100% compatible.
 */
export class VsmmStore {
	constructor(rootDir) {
		this.rootDir = rootDir;
		this.queue = Promise.resolve();
	}

	serialize(task) {
		const next = this.queue.then(task, task);
		this.queue = next.then(() => undefined, () => undefined);
		return next;
	}

	validateNoteId(id) {
		if (typeof id !== 'string' || !id || isAbsolute(id)) {
			throw new Error('유효하지 않은 메모 경로입니다.');
		}
		const normalized = id.replace(/\\/g, '/');
		const parts = normalized.split('/');
		if (parts.some(seg => !seg || seg === '.' || seg === '..' || seg.startsWith('.') || /[:]/.test(seg))) {
			throw new Error('메모 폴더 바깥의 경로에는 접근할 수 없습니다.');
		}
		if (!noteSuffix(normalized)) {
			throw new Error('지원하지 않는 메모 확장자입니다.');
		}
		return normalized;
	}

	async ensureRoot() {
		await mkdir(this.rootDir, { recursive: true });
	}

	async resolveNotePath(id, mustExist = true) {
		await this.ensureRoot();
		const cleanId = this.validateNoteId(id);
		const target = join(this.rootDir, cleanId);
		const rootReal = await realpath(this.rootDir);
		if (mustExist) {
			const [canonical, info] = await Promise.all([realpath(target), lstat(target)]);
			const rel = relative(rootReal, canonical);
			if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || !info.isFile()) {
				throw new Error('메모에 접근할 수 없습니다.');
			}
			return { cleanId, filePath: canonical, stat: info };
		}
		const rel = relative(this.rootDir, target);
		if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
			throw new Error('메모 폴더 바깥에는 저장할 수 없습니다.');
		}
		return { cleanId, filePath: target, stat: null };
	}

	async scanNotes() {
		await this.ensureRoot();
		const found = [];
		const walk = async rel => {
			const dir = rel ? join(this.rootDir, rel) : this.rootDir;
			let entries;
			try {
				entries = await readdir(dir, { withFileTypes: true });
			} catch {
				return;
			}
			for (const entry of entries) {
				if (entry.name.startsWith('.')) continue;
				const childRel = rel ? `${rel}/${entry.name}` : entry.name;
				if (entry.isDirectory()) {
					await walk(childRel);
				} else if (entry.isFile() && noteSuffix(entry.name)) {
					found.push(childRel);
				}
			}
		};
		await walk('');
		return found;
	}

	async readMetaFile() {
		try {
			const raw = await readFile(join(this.rootDir, META_FILE_NAME), 'utf8');
			return parseMeta(raw);
		} catch {
			return emptyMeta();
		}
	}

	async writeMetaFile(meta) {
		await this.ensureRoot();
		await writeFile(join(this.rootDir, META_FILE_NAME), serializeMeta(meta), 'utf8');
	}

	async readReminders() {
		try {
			const raw = await readFile(join(this.rootDir, REMINDERS_FILE_NAME), 'utf8');
			return JSON.parse(raw).map(([uid, dueAt, reminderId = 'legacy', completed = false, snoozedUntil = null]) => [uid, dueAt, reminderId, completed, snoozedUntil]);
		} catch (error) {
			if (error.code === 'ENOENT') {
				return [];
			}
			throw error;
		}
	}

	async writeReminders(reminders) {
		const target = join(this.rootDir, REMINDERS_FILE_NAME);
		const temp = `${target}.${randomBytes(8).toString('hex')}.tmp`;
		try {
			await writeFile(temp, JSON.stringify(reminders) + '\n', 'utf8');
			await rename(temp, target);
		} finally {
			await unlink(temp).catch(() => undefined);
		}
	}

	async getReminders() {
		return this.serialize(async () => {
			const reminders = [];
			const completedReminders = [];
			let nextNotificationAt = null;
			for (const reminder of await this.readReminders()) {
				const [uid, dueAt, reminderId, completed] = reminder;
				(completed ? completedReminders : reminders).push([uid, dueAt, reminderId]);
				const time = nextNotificationTime(reminder);
				if (time !== null && (nextNotificationAt === null || time < nextNotificationAt)) {
					nextNotificationAt = time;
				}
			}
			return { reminders, completedReminders, nextNotificationAt, serverTime: Date.now() };
		});
	}

	async setReminder(uid, dueAt, reminderId = 'legacy') {
		return this.serialize(async () => {
			if (typeof reminderId !== 'string' || !/^(?:legacy|[a-f0-9]{32})$/.test(reminderId)) {
				throw new Error('유효하지 않은 알림 ID입니다.');
			}
			if (dueAt !== null && (!Number.isSafeInteger(dueAt) || Math.abs(dueAt) > 8_640_000_000_000_000)) {
				throw new Error('유효한 날짜와 시간을 선택하세요.');
			}
			const { meta } = await this.syncMetaUnlocked();
			if (!uid || !Object.values(meta.notes).some(entry => entry.uid === uid)) {
				const error = new Error('알림을 설정할 메모를 찾을 수 없습니다.');
				error.statusCode = 404;
				throw error;
			}
			const stored = await this.readReminders();
			const matches = ([noteUid, , id]) => noteUid === uid && id === reminderId;
			if ((stored.find(matches)?.[1] ?? null) === dueAt) {
				return;
			}
			const reminders = stored.filter(reminder => !matches(reminder));
			if (dueAt !== null) {
				reminders.push([uid, dueAt, reminderId, dueAt <= Date.now()]);
			}
			await this.writeReminders(reminders);
		});
	}

	/** Notifies once more in an hour without changing the scheduled date. */
	async snoozeReminder(uid, reminderId = 'legacy') {
		return this.serialize(async () => {
			const reminders = await this.readReminders();
			const index = reminders.findIndex(([noteUid, , id, completed]) => noteUid === uid && id === reminderId && completed);
			if (index < 0) {
				const error = new Error('다시 알릴 알림을 찾을 수 없습니다.');
				error.statusCode = 404;
				throw error;
			}
			const snoozedUntil = Date.now() + REMINDER_SNOOZE_MS;
			reminders[index][4] = snoozedUntil;
			await this.writeReminders(reminders);
			return snoozedUntil;
		});
	}

	async readReminderText(noteId, reminderId) {
		try {
			const { filePath } = await this.resolveNotePath(noteId, true);
			return reminderText(readBlocks(await readFile(filePath, 'utf8')), reminderId);
		} catch {
			// The notification is still useful without the note text.
			return '';
		}
	}

	async claimDueReminders() {
		return this.serialize(async () => {
			const reminders = await this.readReminders();
			const now = Date.now();
			const isDue = reminder => {
				const time = nextNotificationTime(reminder);
				return time !== null && time <= now;
			};
			if (!reminders.some(isDue)) {
				return [];
			}
			const { meta } = await this.syncMetaUnlocked();
			const noteIds = new Map(Object.entries(meta.notes).map(([id, entry]) => [entry.uid, id]));
			const updated = [];
			const notifications = [];
			for (const reminder of reminders) {
				if (!isDue(reminder)) {
					updated.push(reminder);
					continue;
				}
				const [uid, dueAt, reminderId] = reminder;
				const id = noteIds.get(uid);
				if (id) {
					updated.push([uid, dueAt, reminderId, true]);
					notifications.push({ uid, reminderId, dueAt, name: displayName(id), text: await this.readReminderText(id, reminderId) });
				}
			}
			await this.writeReminders(updated);
			return notifications.sort((a, b) => a.dueAt - b.dueAt);
		});
	}

	async collectTimestamps(ids) {
		const map = new Map();
		await Promise.all(ids.map(async id => {
			try {
				const info = await lstat(join(this.rootDir, id));
				const modifiedAt = Number.isFinite(info.mtimeMs) ? info.mtimeMs : 0;
				const createdAt = Number.isFinite(info.birthtimeMs) && info.birthtimeMs > 0
					? info.birthtimeMs
					: (Number.isFinite(info.ctimeMs) && info.ctimeMs > 0 ? info.ctimeMs : modifiedAt);
				map.set(id, { createdAt, modifiedAt });
			} catch {
				map.set(id, { createdAt: 0, modifiedAt: 0 });
			}
		}));
		return map;
	}

	async syncMetaUnlocked() {
		const [discovered, stored] = await Promise.all([this.scanNotes(), this.readMetaFile()]);
		const { meta, changed } = reconcileMeta(stored, discovered);
		if (changed) {
			await this.writeMetaFile(meta);
		}
		return { meta, discovered };
	}

	async getTree(sort = { by: 'name', direction: 'asc' }) {
		return this.serialize(async () => {
			const { meta, discovered } = await this.syncMetaUnlocked();
			const timestamps = await this.collectTimestamps(discovered);
			const { notes, favorites } = buildTree(meta, timestamps, sort);
			return { rootDir: this.rootDir, notes, favorites, meta, serverTime: Date.now() };
		});
	}

	async getManifest() {
		return this.serialize(async () => {
			const { meta, discovered } = await this.syncMetaUnlocked();
			const files = await Promise.all(discovered.map(async id => {
				const fullPath = join(this.rootDir, id);
				const [content, info] = await Promise.all([readFile(fullPath, 'utf8'), lstat(fullPath)]);
				return {
					id,
					uid: meta.notes[id]?.uid ?? '',
					name: displayName(id),
					format: noteFormat(id),
					mtimeMs: Math.round(info.mtimeMs),
					size: info.size,
					rev: sha256(content)
				};
			}));
			return { meta, files, serverTime: Date.now() };
		});
	}

	async getNote(id) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const { cleanId, filePath, stat } = await this.resolveNotePath(id, true);
			const content = await readFile(filePath, 'utf8');
			const format = noteFormat(cleanId);
			const suffix = noteSuffix(cleanId).toLowerCase();
			let markdown = content;
			if (suffix === PAGE_EXTENSION) {
				try {
					markdown = blocksToMarkdown(readBlocks(content));
				} catch {
					markdown = content;
				}
			}
			return {
				id: cleanId,
				uid: meta.notes[cleanId]?.uid ?? '',
				name: displayName(cleanId),
				format,
				extension: suffix,
				content,
				markdown,
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(content)
			};
		});
	}

	async createNote({ name, parentId = null, format = 'markdown', content, explicitId }) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const resolvedParent = parentId && meta.notes[parentId] ? parentId : null;
			const targetFormat = format === 'text' ? 'text' : 'markdown';
			let cleanId;
			let targetPath;
			let finalContent;

			if (explicitId) {
				const validated = await this.resolveNotePath(explicitId, false);
				cleanId = validated.cleanId;
				targetPath = validated.filePath;
				await mkdir(dirname(targetPath), { recursive: true });
				finalContent = typeof content === 'string'
					? content
					: (noteFormat(cleanId) === 'text' ? '' : newPage(displayName(cleanId)));
				await writeFile(targetPath, finalContent, 'utf8');
			} else {
				const trimmed = typeof name === 'string' ? name.trim() : '';
				const stem = noteName(trimmed);
				if (!validName(stem)) {
					throw new Error('200자 이내의 유효한 메모 이름을 입력하세요.');
				}
				if (hasSiblingWithName(meta, resolvedParent, stem, targetFormat)) {
					throw new Error(`이름이 "${stem}"인 메모가 이미 있습니다.`);
				}
				const ext = targetFormat === 'text' ? TEXT_PAGE_EXTENSION : PAGE_EXTENSION;
				finalContent = typeof content === 'string'
					? (targetFormat === 'text' ? content : (content.trim().startsWith('{') ? content : markdownToBlocksDocument(content, stem)))
					: (targetFormat === 'text' ? '' : newPage(stem));

				let written = null;
				for (let attempt = 0; attempt < 8; attempt++) {
					const candidateName = `${generateFilePrefix()}${stem}${ext}`;
					const candidatePath = join(this.rootDir, candidateName);
					try {
						await writeFile(candidatePath, finalContent, { flag: 'wx', encoding: 'utf8' });
						written = { cleanId: candidateName, targetPath: candidatePath };
						break;
					} catch (error) {
						if (error?.code !== 'EEXIST') throw error;
					}
				}
				if (!written) {
					throw new Error(`이름이 "${stem}"인 메모를 생성할 수 없습니다.`);
				}
				cleanId = written.cleanId;
				targetPath = written.targetPath;
			}

			let maxOrder = -1;
			for (const entry of Object.values(meta.notes)) {
				if (entry.parent === resolvedParent && entry.order > maxOrder) {
					maxOrder = entry.order;
				}
			}
			const uid = meta.notes[cleanId]?.uid ?? generateUid();
			const nextMeta = {
				version: 1,
				notes: {
					...meta.notes,
					[cleanId]: { uid, parent: resolvedParent, order: maxOrder + 1 }
				},
				favorites: [...meta.favorites]
			};
			await this.writeMetaFile(nextMeta);
			const stat = await lstat(targetPath);
			return {
				id: cleanId,
				uid,
				name: displayName(cleanId),
				format: noteFormat(cleanId),
				content: finalContent,
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(finalContent)
			};
		});
	}

	/**
	 * Saves note content (raw `.vsmm`/`.txt`/`.md` from vs Hoon, or markdown from web UI).
	 */
	async saveNote({ id, content, markdown, expectedRev, force = true, meta: incomingMeta }) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const { cleanId, filePath } = await this.resolveNotePath(id, false);
			await mkdir(dirname(filePath), { recursive: true });

			let existingContent;
			try {
				existingContent = await readFile(filePath, 'utf8');
			} catch {
				existingContent = undefined;
			}

			if (!force && expectedRev && existingContent !== undefined) {
				const currentRev = sha256(existingContent);
				if (currentRev !== expectedRev) {
					const err = new Error('다른 위치에서 메모가 수정되었습니다. 새로 읽어온 뒤 다시 저장하세요.');
					err.statusCode = 409;
					err.currentRev = currentRev;
					throw err;
				}
			}

			const suffix = noteSuffix(cleanId).toLowerCase();
			let nextContent;
			if (typeof content === 'string') {
				nextContent = content;
			} else if (typeof markdown === 'string') {
				nextContent = suffix === PAGE_EXTENSION
					? markdownToBlocksDocument(markdown, displayName(cleanId))
					: markdown;
			} else {
				throw new Error('저장할 메모 내용이 없습니다.');
			}

			await writeFile(filePath, nextContent, 'utf8');

			let updatedMeta = meta;
			if (incomingMeta && incomingMeta.version === 1 && incomingMeta.notes) {
				const parsed = parseMeta(JSON.stringify(incomingMeta));
				const discovered = await this.scanNotes();
				updatedMeta = reconcileMeta(parsed, discovered).meta;
				await this.writeMetaFile(updatedMeta);
			} else if (!meta.notes[cleanId]) {
				const discovered = await this.scanNotes();
				updatedMeta = reconcileMeta(meta, discovered).meta;
				await this.writeMetaFile(updatedMeta);
			}

			const stat = await lstat(filePath);
			return {
				id: cleanId,
				uid: updatedMeta.notes[cleanId]?.uid ?? '',
				name: displayName(cleanId),
				format: noteFormat(cleanId),
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(nextContent)
			};
		});
	}

	async saveMeta(incomingMeta) {
		return this.serialize(async () => {
			const parsed = parseMeta(JSON.stringify(incomingMeta));
			const discovered = await this.scanNotes();
			const { meta } = reconcileMeta(parsed, discovered);
			await this.writeMetaFile(meta);
			return { meta, serverTime: Date.now() };
		});
	}

	async renameOrConvert({ id, newName, format, explicitNewId, content, meta: incomingMeta }) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const { cleanId: oldId, filePath: oldPath } = await this.resolveNotePath(id, true);
			const oldSuffix = noteSuffix(oldPath);
			const oldFormat = noteFormat(oldSuffix);

			let newId;
			let targetPath;
			let finalContent;

			if (explicitNewId) {
				const validated = await this.resolveNotePath(explicitNewId, false);
				newId = validated.cleanId;
				targetPath = validated.filePath;
				await mkdir(dirname(targetPath), { recursive: true });
				if (typeof content === 'string') {
					await writeFile(targetPath, content, 'utf8');
					if (oldPath.toLowerCase() !== targetPath.toLowerCase()) {
						await unlink(oldPath).catch(() => undefined);
					}
					finalContent = content;
				} else if (oldPath !== targetPath) {
					await rename(oldPath, targetPath);
					finalContent = await readFile(targetPath, 'utf8');
				} else {
					finalContent = await readFile(targetPath, 'utf8');
				}
			} else {
				const stem = noteName(typeof newName === 'string' && newName.trim() ? newName.trim() : displayName(oldId));
				if (!validName(stem)) {
					throw new Error('200자 이내의 유효한 메모 이름을 입력하세요.');
				}
				const targetFormat = format === 'text' || format === 'markdown' ? format : oldFormat;
				const parentId = meta.notes[oldId]?.parent ?? null;
				if (hasSiblingWithName(meta, parentId, stem, targetFormat, oldId)) {
					throw new Error(`이름이 "${stem}"인 메모가 이미 있습니다.`);
				}
				const ext = targetFormat === 'text' ? TEXT_PAGE_EXTENSION : (oldFormat === 'markdown' ? oldSuffix : PAGE_EXTENSION);
				const prefix = extractNoteFilePrefix(basename(oldPath)) || generateFilePrefix();
				targetPath = join(dirname(oldPath), `${prefix}${stem}${ext}`);
				newId = relative(this.rootDir, targetPath).split(sep).join('/');

				const raw = await readFile(oldPath, 'utf8');
				if (targetFormat !== oldFormat) {
					finalContent = targetFormat === 'text'
						? noteContentToPlainText(raw, oldSuffix)
						: plainTextToBlocksDocument(raw, stem);
					await writeFile(targetPath, finalContent, 'utf8');
					if (oldPath.toLowerCase() !== targetPath.toLowerCase()) {
						await unlink(oldPath).catch(() => undefined);
					}
				} else {
					if (oldPath !== targetPath) {
						await rename(oldPath, targetPath);
					}
					finalContent = raw;
				}
			}

			let nextMeta;
			if (incomingMeta && incomingMeta.version === 1) {
				const discovered = await this.scanNotes();
				nextMeta = reconcileMeta(parseMeta(JSON.stringify(incomingMeta)), discovered).meta;
			} else {
				const nextNotes = {};
				for (const [k, v] of Object.entries(meta.notes)) {
					const tk = k === oldId ? newId : k;
					const tp = v.parent === oldId ? newId : v.parent;
					nextNotes[tk] = { ...v, parent: tp };
				}
				nextMeta = {
					version: 1,
					notes: nextNotes,
					favorites: meta.favorites.map(fav => fav === oldId ? newId : fav)
				};
			}
			await this.writeMetaFile(nextMeta);
			const stat = await lstat(targetPath);
			return {
				oldId,
				id: newId,
				uid: nextMeta.notes[newId]?.uid ?? '',
				name: displayName(newId),
				format: noteFormat(newId),
				mtimeMs: Math.round(stat.mtimeMs),
				rev: sha256(finalContent)
			};
		});
	}

	async moveNotes(ids, targetParent) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const parent = targetParent && meta.notes[targetParent] ? targetParent : null;
			const nextNotes = { ...meta.notes };
			const moved = [];
			for (const id of ids) {
				const entry = nextNotes[id];
				if (!entry) continue;
				if (parent === id || (parent && isDescendant(meta, parent, id))) continue;
				if (hasSiblingWithName({ ...meta, notes: nextNotes }, parent, displayName(id), noteFormat(id), id)) {
					throw new Error(`이름이 "${displayName(id)}"인 메모가 이미 있습니다.`);
				}
				let maxOrder = -1;
				for (const [otherId, other] of Object.entries(nextNotes)) {
					if (otherId !== id && other.parent === parent && other.order > maxOrder) {
						maxOrder = other.order;
					}
				}
				nextNotes[id] = { ...entry, parent, order: maxOrder + 1 };
				moved.push(id);
			}
			const nextMeta = { version: 1, notes: nextNotes, favorites: [...meta.favorites] };
			await this.writeMetaFile(nextMeta);
			return { moved, meta: nextMeta };
		});
	}

	async setFavorites(ids, pinned) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			let favs = [...meta.favorites];
			for (const id of ids) {
				if (!meta.notes[id]) continue;
				favs = favs.filter(item => item !== id);
				if (pinned) favs.push(id);
			}
			const nextMeta = { version: 1, notes: { ...meta.notes }, favorites: favs };
			await this.writeMetaFile(nextMeta);
			return { favorites: favs, meta: nextMeta };
		});
	}

	/** Moves a favorite before another one, or to the end when `beforeId` is null. */
	async moveFavorite(id, beforeId = null) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			if (!meta.favorites.includes(id) || (beforeId !== null && !meta.favorites.includes(beforeId))) {
				const error = new Error('즐겨찾기에서 메모를 찾을 수 없습니다.');
				error.statusCode = 404;
				throw error;
			}
			if (id === beforeId) {
				return { favorites: meta.favorites };
			}
			const favorites = meta.favorites.filter(item => item !== id);
			favorites.splice(beforeId === null ? favorites.length : favorites.indexOf(beforeId), 0, id);
			await this.writeMetaFile({ version: 1, notes: { ...meta.notes }, favorites });
			return { favorites };
		});
	}

	async duplicateNotes(ids, targetParent) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const createdIds = [];
			let nextMeta = { version: 1, notes: { ...meta.notes }, favorites: [...meta.favorites] };
			for (const id of ids) {
				if (!meta.notes[id]) continue;
				const { filePath } = await this.resolveNotePath(id, true);
				const content = await readFile(filePath, 'utf8');
				const suffix = noteSuffix(filePath) || PAGE_EXTENSION;
				const format = noteFormat(suffix);
				const parent = targetParent !== undefined ? (targetParent && nextMeta.notes[targetParent] ? targetParent : null) : (meta.notes[id]?.parent ?? null);
				const base = displayName(id);
				let candidate = `${base} 복사본`;
				let n = 2;
				while (hasSiblingWithName(nextMeta, parent, candidate, format)) {
					candidate = `${base} 복사본 ${n++}`;
				}
				const fileName = `${generateFilePrefix()}${candidate}${suffix}`;
				await writeFile(join(this.rootDir, fileName), content, 'utf8');
				let maxOrder = -1;
				for (const entry of Object.values(nextMeta.notes)) {
					if (entry.parent === parent && entry.order > maxOrder) maxOrder = entry.order;
				}
				nextMeta.notes[fileName] = { uid: generateUid(), parent, order: maxOrder + 1 };
				createdIds.push(fileName);
			}
			await this.writeMetaFile(nextMeta);
			return { createdIds, meta: nextMeta };
		});
	}

	async deleteNotes(ids, includeSubtree = true) {
		return this.serialize(async () => {
			const { meta } = await this.syncMetaUnlocked();
			const targets = new Set();
			for (const id of ids) {
				if (includeSubtree && meta.notes[id]) {
					for (const sub of collectSubtreeIds(meta, id)) targets.add(sub);
				} else {
					targets.add(id);
				}
			}
			const deleted = [];
			for (const id of targets) {
				try {
					const { cleanId, filePath } = await this.resolveNotePath(id, true);
					await unlink(filePath);
					deleted.push(cleanId);
				} catch {
					// Already missing
				}
			}
			const nextNotes = {};
			for (const [id, entry] of Object.entries(meta.notes)) {
				if (!targets.has(id)) {
					nextNotes[id] = {
						...entry,
						parent: entry.parent && targets.has(entry.parent) ? null : entry.parent
					};
				}
			}
			const nextMeta = {
				version: 1,
				notes: nextNotes,
				favorites: meta.favorites.filter(id => !targets.has(id))
			};
			await this.writeMetaFile(nextMeta);
			return { deleted, meta: nextMeta };
		});
	}
}
