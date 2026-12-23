import MarkdownIt from 'markdown-it';

const markdownRenderer = new MarkdownIt({ html: true, linkify: true, breaks: false });

export const templateTargets = {
	html: ['md', 'text'],
	md: ['html', 'text'],
	text: ['html', 'md', 'unicode', 'json'],
	unicode: ['text'],
	json: ['text']
};

export function convertTemplate(input, source, target, options = {}) {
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
			return textToUnicode(input, Boolean(options.preserveAscii));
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

export function markdownToHtml(markdown) {
	const source = String(markdown || '').replace(/^\ufeff/, '');
	if (!source.trim()) {
		return '';
	}
	const rendered = markdownRenderer.render(source);
	return rendered
		.replace(/<li>\[([ xX])\]\s*/g, (_, mark) =>
			`<li class="task-list-item"><input type="checkbox" disabled${mark.toLowerCase() === 'x' ? ' checked' : ''}> `
		)
		.trim();
}

export function markdownToText(markdown) {
	const html = markdownToHtml(markdown);
	return html ? htmlToText(html) : '';
}

export function textToHtml(text) {
	const clean = String(text || '').replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/^[ \t]+$/gm, '');
	if (!clean.trim()) {
		return '';
	}
	const parts = clean.replace(/^\n+|\n+$/g, '').split(/(\n{2,})/);
	const chunks = [];
	for (const part of parts) {
		if (!part) continue;
		if (/^\n{2,}$/.test(part)) {
			const extraBlankLines = part.length - 2;
			for (let i = 0; i < extraBlankLines; i++) {
				chunks.push('<p><br></p>');
			}
		} else {
			chunks.push(`<p>${escapeHtml(part).replace(/\n/g, '<br>\n')}</p>`);
		}
	}
	return chunks.join('\n');
}

export function textToMarkdown(text) {
	const clean = String(text || '').replace(/^\ufeff/, '').replace(/\r\n/g, '\n').replace(/^[ \t]+$/gm, '');
	if (!clean.trim()) {
		return '';
	}
	const escapeLine = line => line
		.replace(/([\\`*_~[\]])/g, '\\$1')
		.replace(/^([ \t]*)(#{1,6}|>|[-+*])(?=[ \t])/, '$1\\$2')
		.replace(/^([ \t]*)(\d+)\.(?=[ \t])/, '$1$2\\.');

	const parts = clean.replace(/^\n+|\n+$/g, '').split(/(\n{2,})/);
	const chunks = [];
	for (const part of parts) {
		if (!part) continue;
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

export function textToUnicode(text, preserveAscii = false) {
	const clean = String(text || '').replace(/^\ufeff/, '');
	if (!clean) return '';
	let result = '';
	for (let i = 0; i < clean.length; i++) {
		const code = clean.charCodeAt(i);
		if (code === 0x0a || code === 0x0d) {
			result += clean[i];
		} else if (preserveAscii && code <= 0x7f) {
			result += clean[i];
		} else {
			result += '\\u' + code.toString(16).toUpperCase().padStart(4, '0');
		}
	}
	return result;
}

export function unicodeToText(input) {
	const clean = String(input || '').replace(/^\ufeff/, '');
	if (!clean) return '';
	return clean
		.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (match, hex) => {
			const code = Number.parseInt(hex, 16);
			return code <= 0x10ffff ? String.fromCodePoint(code) : match;
		})
		.replace(/\\u([0-9a-fA-F]{4})/g, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)))
		.replace(/\bU\+([0-9a-fA-F]{4,6})\b/g, (match, hex) => {
			const code = Number.parseInt(hex, 16);
			return code <= 0x10ffff ? String.fromCodePoint(code) : match;
		});
}

export function textToJson(text) {
	const clean = String(text || '').replace(/^\ufeff/, '').replace(/\r\n/g, '\n').trim();
	if (!clean) return '{}';
	try {
		const parsed = JSON.parse(clean);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			return JSON.stringify(parsed, undefined, 2);
		}
		return JSON.stringify({ value: parsed }, undefined, 2);
	} catch {
		// Fall through to structured text parsing
	}

	const lines = clean.split('\n');
	const nonEmpty = lines.map(l => l.trim()).filter(Boolean);

	const pairs = [];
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
		const result = {};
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

	if (nonEmpty.length >= 2 && nonEmpty.every(line => line.includes('\t'))) {
		const headers = lines[0].split('\t').map(cell => cell.trim());
		if (headers.length >= 2 && headers.every(Boolean)) {
			const items = lines.slice(1).filter(line => line.trim()).map(row => {
				const cells = row.split('\t');
				const record = {};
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

export function jsonToText(input) {
	const clean = String(input || '').replace(/^\ufeff/, '').trim();
	if (!clean) return '';
	try {
		const parsed = JSON.parse(clean);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			const entries = Object.entries(parsed);
			if (entries.length === 1 && entries[0][0] === 'text' && typeof entries[0][1] === 'string') {
				return entries[0][1];
			}
			if (entries.length === 2 && typeof parsed.text === 'string' && Array.isArray(parsed.lines)) {
				return parsed.text;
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

function parseScalarValue(raw) {
	if (!raw) return '';
	if (raw === 'true') return true;
	if (raw === 'false') return false;
	if (raw === 'null') return null;
	if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(raw)) {
		const num = Number(raw);
		if (Number.isFinite(num)) return num;
	}
	if ((raw.startsWith('{') && raw.endsWith('}')) || (raw.startsWith('[') && raw.endsWith(']')) || (raw.startsWith('"') && raw.endsWith('"'))) {
		try { return JSON.parse(raw); } catch { return raw; }
	}
	return raw;
}

function escapeHtml(text) {
	return text
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const ignoredTags = new Set(['script', 'style', 'noscript', 'template', 'head', 'title']);
const blockTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'article', 'main', 'header', 'footer', 'nav', 'aside', 'blockquote', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'pre', 'hr']);
const namedEntities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };

function decodeEntities(text) {
	return text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (entity, body) => {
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

function parseAttrs(raw) {
	const attrs = {};
	const attrPattern = /([a-zA-Z0-9:_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
	let match;
	while ((match = attrPattern.exec(raw)) !== null) {
		attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
	}
	return attrs;
}

function parseHtml(source) {
	const root = { kind: 'element', tag: 'root', attrs: {}, children: [] };
	const stack = [root];
	const tokenPattern = /<!--[\s\S]*?-->|<!DOCTYPE[^>]*>|<\/([a-zA-Z][a-zA-Z0-9:-]*)\s*>|<([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^<>'"=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*(\/?)>|([^<]+)/gi;
	let match;
	while ((match = tokenPattern.exec(source)) !== null) {
		const [full, closeTag, openTag, rawAttrs, selfClose, text] = match;
		if (full.startsWith('<!--') || /^<!DOCTYPE/i.test(full)) continue;
		const current = stack[stack.length - 1];
		if (text !== undefined) {
			current.children.push({ kind: 'text', text: decodeEntities(text) });
			continue;
		}
		if (closeTag) {
			const lower = closeTag.toLowerCase();
			for (let i = stack.length - 1; i > 0; i--) {
				if (stack[i].tag === lower) {
					stack.length = i;
					break;
				}
			}
			continue;
		}
		if (openTag) {
			const tag = openTag.toLowerCase();
			const el = { kind: 'element', tag, attrs: parseAttrs(rawAttrs ?? ''), children: [] };
			current.children.push(el);
			if (!selfClose && !voidTags.has(tag)) stack.push(el);
		}
	}
	return root;
}

function collapseText(text) {
	return text.replace(/\s+/g, ' ');
}

function rawText(nodes) {
	let result = '';
	for (const node of nodes) {
		if (node.kind === 'text') result += node.text;
		else if (node.tag === 'br') result += '\n';
		else if (!ignoredTags.has(node.tag)) result += rawText(node.children);
	}
	return result;
}

export function htmlToText(html) {
	const source = String(html || '').replace(/^\ufeff/, '');
	if (!source.trim()) return '';
	const root = parseHtml(source);
	const render = (nodes, inPre) => {
		let out = '';
		for (const node of nodes) {
			if (node.kind === 'text') {
				out += inPre ? node.text : collapseText(node.text);
				continue;
			}
			if (ignoredTags.has(node.tag)) continue;
			if (node.tag === 'br') out += '\n';
			else if (node.tag === 'hr') out += '\n\n';
			else if (node.tag === 'img') out += (node.attrs.alt ?? '').trim();
			else if (node.tag === 'pre') out += `\n\n${rawText(node.children).replace(/^\r?\n/, '').replace(/\r?\n$/, '')}\n\n`;
			else if (node.tag === 'tr') {
				const cells = node.children
					.filter(c => c.kind === 'element' && (c.tag === 'th' || c.tag === 'td'))
					.map(c => render(c.children, false).trim().replace(/\s+/g, ' '));
				if (cells.length) out += `\n${cells.join('\t')}\n`;
			} else if (node.tag === 'li') {
				const inner = render(node.children, false).trim();
				if (inner) out += `\n${inner}\n`;
			} else if (blockTags.has(node.tag)) {
				const inner = render(node.children, inPre).trim();
				if (inner) out += `\n\n${inner}\n\n`;
			} else {
				out += render(node.children, inPre);
			}
		}
		return out;
	};
	return render(root.children, false).replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}

function wrapCode(code) {
	const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map(r => r.length));
	const fence = '`'.repeat(longest + 1);
	const pad = code.startsWith('`') || code.endsWith('`') ? ' ' : '';
	return `${fence}${pad}${code}${pad}${fence}`;
}

export function htmlToMarkdown(html) {
	const source = String(html || '').replace(/^\ufeff/, '');
	if (!source.trim()) return '';
	const root = parseHtml(source);
	const renderChildren = (nodes, ctx) => nodes.map(n => renderNode(n, ctx)).join('');
	const renderInline = (nodes, ctx) => renderChildren(nodes, ctx).replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').trim();

	const renderList = (list, ctx) => {
		const ordered = list.tag === 'ol';
		const startAttr = Number.parseInt(list.attrs.start ?? '1', 10);
		let counter = Number.isFinite(startAttr) ? startAttr : 1;
		const indent = '  '.repeat(ctx.listDepth);
		const lines = [];
		for (const child of list.children) {
			if (child.kind !== 'element' || child.tag !== 'li') continue;
			const marker = ordered ? `${counter++}. ` : '- ';
			let checkbox = '';
			const inlineNodes = [];
			const nestedLists = [];
			for (const itemChild of child.children) {
				if (itemChild.kind === 'element' && itemChild.tag === 'input' && (itemChild.attrs.type ?? '').toLowerCase() === 'checkbox' && !checkbox) {
					checkbox = Object.hasOwn(itemChild.attrs, 'checked') ? '[x] ' : '[ ] ';
				} else if (itemChild.kind === 'element' && (itemChild.tag === 'ul' || itemChild.tag === 'ol')) {
					nestedLists.push(itemChild);
				} else {
					inlineNodes.push(itemChild);
				}
			}
			const text = renderInline(inlineNodes, { ...ctx, listDepth: ctx.listDepth + 1 }).replace(/\n+/g, '\n' + indent + '  ');
			lines.push(`${indent}${marker}${checkbox}${text}`.trimEnd());
			for (const nested of nestedLists) {
				const nestedText = renderList(nested, { ...ctx, listDepth: ctx.listDepth + 1 }).replace(/^\n+|\n+$/g, '');
				if (nestedText) lines.push(nestedText);
			}
		}
		if (!lines.length) return '';
		return ctx.listDepth === 0 ? `\n\n${lines.join('\n')}\n\n` : `\n${lines.join('\n')}`;
	};

	const renderTable = (table, ctx) => {
		const rows = [];
		const collect = el => {
			for (const child of el.children) {
				if (child.kind !== 'element') continue;
				if (child.tag === 'tr') rows.push(child);
				else if (child.tag === 'thead' || child.tag === 'tbody' || child.tag === 'tfoot') collect(child);
			}
		};
		collect(table);
		if (!rows.length) return '';
		const matrix = rows.map(row =>
			row.children
				.filter(c => c.kind === 'element' && (c.tag === 'th' || c.tag === 'td'))
				.map(c => renderInline(c.children, ctx).replace(/\|/g, '\\|').replace(/\n+/g, ' '))
		).filter(cells => cells.length > 0);
		if (!matrix.length) return '';
		const cols = Math.max(...matrix.map(c => c.length));
		const padRow = cells => {
			const p = [...cells];
			while (p.length < cols) p.push('');
			return `| ${p.join(' | ')} |`;
		};
		const header = padRow(matrix[0]);
		const sep = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`;
		const body = matrix.slice(1).map(padRow);
		return `\n\n${[header, sep, ...body].join('\n')}\n\n`;
	};

	const renderNode = (node, ctx) => {
		if (node.kind === 'text') return ctx.inPre ? node.text : collapseText(node.text);
		if (ignoredTags.has(node.tag)) return '';
		switch (node.tag) {
			case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6': {
				const content = renderInline(node.children, ctx);
				return content ? `\n\n${'#'.repeat(Number(node.tag[1]))} ${content}\n\n` : '';
			}
			case 'p': {
				const content = renderInline(node.children, ctx);
				return content ? `\n\n${content}\n\n` : '';
			}
			case 'div': case 'section': case 'article': case 'main': case 'header': case 'footer': case 'nav': case 'aside': case 'body': case 'html': {
				const content = renderChildren(node.children, ctx).trim();
				return content ? `\n\n${content}\n\n` : '';
			}
			case 'br': return '  \n';
			case 'hr': return '\n\n---\n\n';
			case 'strong': case 'b': {
				const content = renderInline(node.children, ctx);
				return content ? `**${content}**` : '';
			}
			case 'em': case 'i': {
				const content = renderInline(node.children, ctx);
				return content ? `*${content}*` : '';
			}
			case 'del': case 's': case 'strike': {
				const content = renderInline(node.children, ctx);
				return content ? `~~${content}~~` : '';
			}
			case 'code': {
				if (ctx.inPre) return rawText(node.children);
				const code = rawText(node.children);
				return code ? wrapCode(code) : '';
			}
			case 'pre': {
				const codeChild = node.children.find(c => c.kind === 'element' && c.tag === 'code');
				const langMatch = /language-([a-zA-Z0-9_+-]+)/.exec(codeChild?.attrs.class ?? node.attrs.class ?? '');
				const lang = langMatch ? langMatch[1] : '';
				const code = rawText(codeChild ? codeChild.children : node.children).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
				const fence = code.includes('```') ? '~~~~' : '```';
				return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
			}
			case 'a': {
				const href = (node.attrs.href ?? '').trim();
				const content = renderInline(node.children, ctx);
				return href ? `[${content || href}](${href})` : content;
			}
			case 'img': {
				const src = (node.attrs.src ?? '').trim();
				const alt = (node.attrs.alt ?? '').trim();
				return src ? `![${alt}](${src})` : alt;
			}
			case 'blockquote': {
				const inner = renderChildren(node.children, ctx).trim();
				return inner ? `\n\n${inner.split('\n').map(l => l ? `> ${l}` : '>').join('\n')}\n\n` : '';
			}
			case 'ul': case 'ol': return renderList(node, ctx);
			case 'table': return renderTable(node, ctx);
			default: return renderChildren(node.children, ctx);
		}
	};

	return renderChildren(root.children, { inPre: false, listDepth: 0 }).replace(/^[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();
}
