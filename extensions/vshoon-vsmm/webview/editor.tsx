/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { useImageSizing, ImageToolbar, type PartialBlock } from './inlineImage';
import { en, ko } from '@blocknote/core/locales';
import { BlockNoteView } from '@blocknote/mantine';
import { FormattingToolbarController, SuggestionMenuController, useCreateBlockNote, type DefaultReactSuggestionItem } from '@blocknote/react';
import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { blocksToPlainText, equivalentMarkdown, extractHeadingTitle, parseNoteLink, readBlocks, writeBlocks } from '../src/page';
import type { EditorRequest, EditorResponse, ExportFormat, Snapshot } from '../src/protocol';
import { app, channel, labels } from './api';
import { imageOptions } from './images';
import { imageInsertion, imageMenuItems } from './insertImage';
import '@blocknote/mantine/style.css';
import './editor.css';

const imageLabels = {
	size: labels.size, width: labels.width, height: labels.height, original: labels.original, ratio: labels.ratio, apply: labels.apply, cancel: labels.cancel,
	inline: labels.inline, block: labels.block, insert: labels.insert, smaller: labels.smaller, larger: labels.larger
};

const vscode = channel<EditorRequest>();
const legacy = labels.format === 'markdown';
const dictionary = document.documentElement.lang.startsWith('ko') ? ko : en;

type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

function normalizeHeadingLevel(level: unknown): HeadingLevel {
	return typeof level === 'number' && Number.isInteger(level) && level >= 1 && level <= 6
		? level as HeadingLevel
		: 1;
}

interface SyncState {
	snapshot?: Snapshot;
	draft?: string;
	sent?: string;
	serialized?: string;
	headingLevel: HeadingLevel;
	save: boolean;
	syncHeading: boolean;
	blocked: boolean;
	loading: boolean;
}

interface Notice {
	kind: 'loading' | 'source' | 'conflict';
	text: string;
}

function isDark(): boolean {
	return document.body.classList.contains('vscode-dark') || document.body.classList.contains('vscode-high-contrast');
}

function filterMenuItems(items: DefaultReactSuggestionItem[], query: string): DefaultReactSuggestionItem[] {
	const needle = query.trim().toLowerCase();
	if (!needle) {
		return items;
	}
	return items.filter(item =>
		item.title.toLowerCase().includes(needle)
		|| (item.subtext?.toLowerCase().includes(needle) ?? false)
		|| (item.aliases?.some(alias => alias.toLowerCase().includes(needle)) ?? false)
	);
}

function LinkIcon() {
	return (
		<svg viewBox={'0 0 16 16'} width={'16'} height={'16'} fill={'none'} stroke={'currentColor'} strokeWidth={'1.4'} strokeLinecap={'round'} strokeLinejoin={'round'} aria-hidden={'true'}>
			<path d={'M6.75 9.25 9.25 6.75'} />
			<path d={'M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11'} />
			<path d={'M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5'} />
		</svg>
	);
}

const interactiveSurfaceSelector = [
	'.notice',
	'.bn-block-content',
	'.bn-side-menu',
	'.bn-toolbar',
	'.bn-formatting-toolbar',
	'.bn-link-toolbar',
	'.bn-suggestion-menu',
	'.bn-slash-menu',
	'.bn-drag-handle-menu',
	'.mantine-Popover-dropdown',
	'.mantine-Menu-dropdown',
	'[role="menu"]',
	'[role="listbox"]',
	'[role="dialog"]',
	'button',
	'a',
	'input',
	'textarea',
	'select',
	'summary'
].join(', ');

function measureParagraphPitch(): number {
	const sample = document.querySelector<HTMLElement>('.bn-editor .bn-block-outer:has(> .bn-block > .bn-block-content[data-content-type="paragraph"])');
	if (sample) {
		const inline = sample.querySelector<HTMLElement>('.bn-inline-content');
		const blockRect = sample.getBoundingClientRect();
		const lineHeight = inline ? Number.parseFloat(getComputedStyle(inline).lineHeight) : Number.NaN;
		if (blockRect.height > 12 && (!Number.isFinite(lineHeight) || blockRect.height < lineHeight * 1.8)) {
			return blockRect.height;
		}
		if (Number.isFinite(lineHeight) && lineHeight > 12) {
			const content = sample.querySelector<HTMLElement>('.bn-block-content');
			const style = content ? getComputedStyle(content) : undefined;
			const pad = style ? (Number.parseFloat(style.paddingTop) || 0) + (Number.parseFloat(style.paddingBottom) || 0) : 6;
			return lineHeight + pad;
		}
	}
	const editorEl = document.querySelector<HTMLElement>('.bn-editor');
	const computedLine = editorEl ? Number.parseFloat(getComputedStyle(editorEl).lineHeight) : Number.NaN;
	return Number.isFinite(computedLine) && computedLine > 12 ? computedLine + 6 : 30;
}

let nextImageRequest = 0;
const pendingImages = new Map<number, (value?: string) => void>();

function requestImage(action: 'save' | 'read', value: string): Promise<string> {
	const request = ++nextImageRequest;
	return new Promise((resolve, reject) => {
		const timer = window.setTimeout(() => pendingImages.get(request)?.(), 150000);
		pendingImages.set(request, result => {
			window.clearTimeout(timer);
			pendingImages.delete(request);
			if (result) {
				resolve(result);
			} else {
				reject(new Error(labels.imageError));
			}
		});
		vscode.postMessage({ type: 'image', request, action, value });
	});
}

function Editor() {
	const [imageError, setImageError] = useState(false);
	const { schema, dialog, showSize } = useImageSizing(imageLabels);
	const reportImageError = () => setImageError(true);
	const editor = useCreateBlockNote({
		schema,
		dictionary,
		...imageOptions(data => requestImage('save', data), url => requestImage('read', url), reportImageError),
		...imageInsertion(() => !legacy, reportImageError)
	});
	const [dark, setDark] = useState(isDark);
	const [notice, setNotice] = useState<Notice | undefined>({ kind: 'loading', text: labels.loading });
	const state = useRef<SyncState>({ headingLevel: 1, save: false, syncHeading: false, blocked: true, loading: false }).current;

	function extractSelectedPlainText(): string | undefined {
		try {
			const view = editor.prosemirrorView;
			const { selection, doc } = view.state;
			if (selection.empty) {
				return undefined;
			}
			// Table cell multi-selection: format rows with tabs and newlines.
			if ('$anchorCell' in selection && '$headCell' in selection) {
				const fragment = selection.content().content;
				const rows: string[] = [];
				fragment.descendants(node => {
					if (node.type.name === 'tableRow') {
						const cells: string[] = [];
						node.forEach(cell => {
							cells.push(cell.textBetween(0, cell.content.size, ' ', ' ').replace(/\r?\n/g, ' '));
						});
						rows.push(cells.join('\t'));
						return false;
					}
					return true;
				});
				if (rows.length > 0) {
					return rows.join('\n');
				}
			}
			// Single block inline selection (paragraph, heading, code block, list item, table cell).
			if (selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock) {
				return doc.textBetween(selection.from, selection.to, '\n', '\n');
			}
			const cut = editor.getSelectionCutBlocks();
			if (cut.blocks.length > 0) {
				return blocksToPlainText(cut.blocks);
			}
			return doc.textBetween(selection.from, selection.to, '\n', '\n');
		} catch {
			return undefined;
		}
	}

	function serialize(): string {
		const value = legacy ? editor.blocksToMarkdownLossy() : writeBlocks(editor.document);
		return state.snapshot?.text.includes('\r\n') ? value.replace(/\r?\n/g, '\r\n') : value;
	}

	function flush(): void {
		if (state.blocked || state.sent !== undefined || !state.snapshot) {
			return;
		}
		if (state.draft !== undefined && state.draft !== state.snapshot.text) {
			state.sent = state.draft;
			vscode.postMessage({ type: 'edit', version: state.snapshot.version, text: state.sent });
		} else {
			state.draft = undefined;
			if (state.save) {
				state.save = false;
				state.syncHeading = false;
				vscode.postMessage({ type: 'save' });
			} else if (state.syncHeading) {
				state.syncHeading = false;
				vscode.postMessage({ type: 'syncHeading' });
			}
		}
	}

	function load(snapshot: Snapshot): void {
		state.snapshot = snapshot;
		state.draft = undefined;
		state.sent = undefined;
		state.loading = true;
		state.blocked = false;
		try {
			const blocks = legacy ? editor.tryParseMarkdownToBlocks(snapshot.text) : readBlocks(snapshot.text) as PartialBlock[];
			editor.replaceBlocks(editor.document, blocks.length ? blocks : [{ type: 'paragraph' }]);
			const firstBlock = editor.document[0];
			state.headingLevel = firstBlock?.type === 'heading' ? normalizeHeadingLevel(firstBlock.props.level) : 1;
			state.serialized = serialize();
			if (legacy && !equivalentMarkdown(snapshot.text, state.serialized)) {
				state.blocked = true;
				setNotice({ kind: 'source', text: labels.legacy });
			} else {
				setNotice(undefined);
			}
		} catch {
			state.blocked = true;
			setNotice({ kind: 'source', text: labels.invalid });
		} finally {
			state.loading = false;
		}
	}

	function conflict(snapshot: Snapshot, reason: string): void {
		state.snapshot = snapshot;
		state.sent = undefined;
		state.blocked = true;
		state.save = false;
		setNotice({ kind: 'conflict', text: reason });
	}

	function receive(snapshot: Snapshot): void {
		if (state.snapshot && snapshot.version < state.snapshot.version) {
			return;
		}
		if (state.sent !== undefined && state.sent === snapshot.text) {
			state.snapshot = snapshot;
			state.sent = undefined;
			flush();
		} else if (state.snapshot?.text === snapshot.text) {
			state.snapshot = snapshot;
		} else if (state.draft !== undefined) {
			conflict(snapshot, labels.changed);
		} else {
			const first = !state.snapshot;
			load(snapshot);
			if (first && !state.blocked) {
				requestAnimationFrame(() => {
					if (document.hasFocus()) {
						editor.focus();
					}
				});
			}
		}
	}

	function ensureLeadingHeading(): void {
		const first = editor.document[0];
		if (first && first.type === 'heading') {
			state.headingLevel = normalizeHeadingLevel(first.props.level);
			return;
		}
		state.loading = true;
		try {
			const level = state.headingLevel;
			if (!first) {
				editor.replaceBlocks(editor.document, [
					{ type: 'heading', props: { level }, content: [{ type: 'text', text: labels.name, styles: {} }] },
					{ type: 'paragraph', content: [] }
				]);
			} else if (first.type === 'paragraph' && (!Array.isArray(first.content) || first.content.length === 0) && first.children.length === 0) {
				editor.updateBlock(first, { type: 'heading', props: { level } });
			} else {
				editor.insertBlocks(
					[{ type: 'heading', props: { level }, content: [{ type: 'text', text: labels.name, styles: {} }] }],
					first,
					'before'
				);
			}
		} finally {
			state.loading = false;
		}
	}

	function changed(): void {
		if (state.loading || state.blocked) {
			return;
		}
		ensureLeadingHeading();
		const text = serialize();
		if (text !== state.serialized) {
			state.serialized = text;
			state.draft = text;
			flush();
		}
	}

	function exported(request: number, format: ExportFormat): void {
		if (legacy && state.blocked && state.draft === undefined && state.snapshot) {
			vscode.postMessage({ type: 'exported', request, markdown: state.snapshot.text });
			return;
		}
		if (state.blocked) {
			vscode.postMessage({ type: 'exported', request });
			return;
		}
		if (format === 'markdown') {
			vscode.postMessage({ type: 'exported', request, markdown: legacy && !state.draft ? state.snapshot?.text : editor.blocksToMarkdownLossy() });
		}
	}

	async function getSlashMenuItems(query: string): Promise<DefaultReactSuggestionItem[]> {
		const noteLinkItem: DefaultReactSuggestionItem = {
			title: labels.insertNoteLinkTitle,
			subtext: labels.insertNoteLinkSubtext,
			group: labels.insertNoteLinkGroup,
			aliases: ['note', 'link', 'hyperlink', 'page', '노트', '링크', '하이퍼링크', '메모'],
			badge: 'Ctrl+Shift+L',
			icon: <LinkIcon />,
			onItemClick: () => {
				vscode.postMessage({ type: 'pickNoteLink' });
			}
		};
		const defaults = imageMenuItems(editor, !legacy, labels.imageBlock, reportImageError);
		return filterMenuItems([noteLinkItem, ...defaults], query);
	}

	useEffect(() => {
		const theme = new MutationObserver(() => setDark(isDark()));
		theme.observe(document.body, { attributes: true, attributeFilter: ['class'] });
		const onMessage = (event: MessageEvent<EditorResponse>) => {
			if (event.origin !== window.origin || !event.data) {
				return;
			}
			const message = event.data;
			switch (message.type) {
				case 'image':
					pendingImages.get(message.request)?.(message.value);
					break;
				case 'document':
					receive(message);
					break;
				case 'forceReload':
					load(message.document);
					break;
				case 'rejected':
					conflict(message.document, message.message);
					break;
				case 'export':
					exported(message.request, message.format);
					break;
				case 'insertLink':
					if (!state.blocked && message.href && message.text) {
						editor.focus();
						editor.createLink(message.href, message.text);
					}
					break;
			}
		};
		const onKey = (event: KeyboardEvent) => {
			const mod = event.metaKey || event.ctrlKey;
			if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
				event.preventDefault();
				event.stopPropagation();
				state.save = true;
				flush();
			} else if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'l') {
				event.preventDefault();
				event.stopPropagation();
				if (!state.blocked) {
					vscode.postMessage({ type: 'pickNoteLink' });
				}
			} else if (!mod && !event.altKey && !event.shiftKey && event.key === 'F2') {
				event.preventDefault();
				event.stopPropagation();
				vscode.postMessage({ type: 'renameNote' });
			}
		};
		const onBlur = () => {
			if (state.blocked || state.loading || !state.snapshot) {
				return;
			}
			const current = serialize();
			const heading = extractHeadingTitle(current, legacy);
			if (heading && heading !== labels.name) {
				if (current !== state.serialized) {
					state.serialized = current;
					state.draft = current;
				}
				state.syncHeading = true;
				flush();
			}
		};
		const onClick = (event: MouseEvent) => {
			const anchor = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>('a[href]') : null;
			if (!anchor) {
				return;
			}
			const href = anchor.getAttribute('href') ?? '';
			const uid = parseNoteLink(href);
			if (uid) {
				event.preventDefault();
				event.stopPropagation();
				vscode.postMessage({ type: 'openNoteLink', uid });
				return;
			}
			if ((event.ctrlKey || event.metaKey) && /^(?:https?:\/\/|mailto:)/i.test(href)) {
				event.preventDefault();
				event.stopPropagation();
				vscode.postMessage({ type: 'openExternal', url: href });
			}
		};
		const onCanvasClick = (event: MouseEvent) => {
			if (state.blocked || event.button !== 0 || event.defaultPrevented) {
				return;
			}
			const target = event.target instanceof Element ? event.target : null;
			if (!target || target.closest(interactiveSurfaceSelector)) {
				return;
			}
			const selection = window.getSelection();
			if (selection && !selection.isCollapsed) {
				return;
			}
			if (document.querySelector('.bn-suggestion-menu, .mantine-Menu-dropdown, .mantine-Popover-dropdown')) {
				return;
			}

			const blocks = editor.document;
			if (!blocks.length) {
				editor.focus();
				return;
			}
			const blockEls = Array.from(document.querySelectorAll<HTMLElement>('.bn-editor .bn-block[data-id]'));
			if (!blockEls.length) {
				editor.focus();
				return;
			}

			const topLevelOuters = Array.from(document.querySelectorAll<HTMLElement>('.bn-editor > .bn-block-group > .bn-block-outer'));
			const firstRect = (topLevelOuters[0] ?? blockEls[0]).getBoundingClientRect();
			const lastRect = (topLevelOuters[topLevelOuters.length - 1] ?? blockEls[blockEls.length - 1]).getBoundingClientRect();

			// Clicking in empty space below the last block inserts enough empty lines to reach the clicked row.
			if (event.clientY > lastRect.bottom) {
				event.preventDefault();
				const last = blocks[blocks.length - 1];
				const pitch = measureParagraphPitch();
				const linesToAdd = Math.max(1, Math.min(80, Math.ceil((event.clientY - lastRect.bottom) / pitch)));
				const newBlocks: PartialBlock[] = Array.from({ length: linesToAdd }, () => ({ type: 'paragraph', content: [] }));
				const inserted = editor.insertBlocks(newBlocks, last, 'after');
				const targetBlock = inserted[inserted.length - 1];
				if (targetBlock) {
					editor.setTextCursorPosition(targetBlock, 'end');
				}
				editor.focus();
				return;
			}

			// Clicking above the first block focuses its start.
			if (event.clientY < firstRect.top) {
				event.preventDefault();
				editor.setTextCursorPosition(blocks[0], 'start');
				editor.focus();
				return;
			}

			// Clicking in side margins or gaps beside an existing block focuses the nearest line.
			let matchEl: HTMLElement | undefined;
			let bestDistance = Number.POSITIVE_INFINITY;
			for (const el of blockEls) {
				const rect = el.getBoundingClientRect();
				if (event.clientY >= rect.top && event.clientY <= rect.bottom) {
					matchEl = el;
					break;
				}
				const distance = Math.min(Math.abs(event.clientY - rect.top), Math.abs(event.clientY - rect.bottom));
				if (distance < bestDistance) {
					bestDistance = distance;
					matchEl = el;
				}
			}
			const blockId = matchEl?.dataset.id;
			if (blockId) {
				const rect = matchEl!.getBoundingClientRect();
				// Leave the left block-handle gutter untouched so drag/plus controls remain easy to hit.
				if (event.clientX >= rect.left - 52 && event.clientX < rect.left) {
					return;
				}
				event.preventDefault();
				editor.setTextCursorPosition(blockId, event.clientX < rect.left ? 'start' : 'end');
				editor.focus();
			}
		};
		let pendingClipboardText: string | undefined;
		const isEditorClipboardTarget = (target: EventTarget | null): boolean => {
			if (!(target instanceof Node)) {
				return false;
			}
			const editorEl = editor.domElement ?? document.querySelector<HTMLElement>('.bn-editor');
			if (!editorEl || !editorEl.contains(target)) {
				return false;
			}
			const element = target instanceof Element ? target : target.parentElement;
			if (element?.closest('input, textarea, [contenteditable="false"]')) {
				return false;
			}
			return true;
		};
		const onBeforeCopyOrCut = (event: ClipboardEvent) => {
			pendingClipboardText = undefined;
			if (state.blocked || !isEditorClipboardTarget(event.target)) {
				return;
			}
			pendingClipboardText = extractSelectedPlainText();
		};
		const onAfterCopyOrCut = (event: ClipboardEvent) => {
			const text = pendingClipboardText;
			pendingClipboardText = undefined;
			if (text !== undefined && event.clipboardData) {
				// Keep blocknote/html and text/html intact for rich paste, but provide clean plain text instead of Markdown syntax.
				event.clipboardData.setData('text/plain', text);
			}
		};
		window.addEventListener('message', onMessage);
		window.addEventListener('keydown', onKey, true);
		window.addEventListener('blur', onBlur);
		document.addEventListener('click', onClick, true);
		document.addEventListener('click', onCanvasClick);
		document.addEventListener('copy', onBeforeCopyOrCut, true);
		document.addEventListener('cut', onBeforeCopyOrCut, true);
		document.addEventListener('copy', onAfterCopyOrCut, false);
		document.addEventListener('cut', onAfterCopyOrCut, false);
		vscode.postMessage({ type: 'ready' });
		return () => {
			theme.disconnect();
			window.removeEventListener('message', onMessage);
			window.removeEventListener('keydown', onKey, true);
			window.removeEventListener('blur', onBlur);
			document.removeEventListener('click', onClick, true);
			document.removeEventListener('click', onCanvasClick);
			document.removeEventListener('copy', onBeforeCopyOrCut, true);
			document.removeEventListener('cut', onBeforeCopyOrCut, true);
			document.removeEventListener('copy', onAfterCopyOrCut, false);
			document.removeEventListener('cut', onAfterCopyOrCut, false);
		};
	}, [editor]);

	return <>
		{notice && <div className={'notice'} role={'status'}>
			<p>{notice.text}</p>
			{notice.kind === 'source' && <button onClick={() => vscode.postMessage({ type: 'openSource' })}>{labels.source}</button>}
			{notice.kind === 'conflict' && <>
				<button onClick={() => vscode.postMessage({ type: 'copyUnsaved', text: state.draft ?? '' })}>{labels.copy}</button>
				<button onClick={() => state.snapshot && load(state.snapshot)}>{labels.reload}</button>
			</>}
		</div>}
		{imageError && <div role="alert"><button onClick={() => setImageError(false)}>{labels.imageError} ×</button></div>}
		<BlockNoteView editor={editor} theme={dark ? 'dark' : 'light'} editable={!notice} onChange={changed} formattingToolbar={false} slashMenu={false}>
			{dialog}
			<FormattingToolbarController formattingToolbar={() => <ImageToolbar editor={editor} showSize={showSize} labels={legacy ? undefined : imageLabels} />} />
			<SuggestionMenuController triggerCharacter={'/'} getItems={getSlashMenuItems} />
		</BlockNoteView>
	</>;
}

createRoot(app).render(<Editor />);
