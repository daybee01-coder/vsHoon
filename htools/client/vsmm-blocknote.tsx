import { imageOptions } from '../../extensions/vshoon-vsmm/webview/images';
import { imageInsertion, imageMenuItems } from '../../extensions/vshoon-vsmm/webview/insertImage';
import { useImageSizing, ImageToolbar, type PartialBlock } from '../../extensions/vshoon-vsmm/webview/inlineImage';
import { ko } from '@blocknote/core/locales';
import { BlockNoteView } from '@blocknote/mantine';
import {
	FormattingToolbarController,
	SuggestionMenuController,
	useCreateBlockNote,
	type DefaultReactSuggestionItem
} from '@blocknote/react';
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import '@blocknote/mantine/style.css';

const imageLabels = {
	size: '이미지 크기', width: '너비 (px)', height: '높이 (px)', original: '원본 크기', ratio: '원본 비율 유지', apply: '적용', cancel: '취소',
	inline: '글자처럼 취급', block: '독립 블록', insert: '인라인 이미지', smaller: '이미지 축소', larger: '이미지 확대'
};

interface NotePayload {
	id: string;
	name: string;
	extension: string;
	content: string;
}

interface MountCallbacks {
	saveImage: (data: string) => Promise<string>;
	readImage: (url: string) => Promise<string>;
	imageError: () => void;
	onChange?: (serialized: string) => void;
	onSave?: () => void;
	onPickNoteLink?: () => void;
	onOpenNoteLink?: (uid: string) => void;
	onOpenExternal?: (url: string) => void;
	onFocusRename?: () => void;
}

interface EditorHandle {
	loadNote: (note: NotePayload) => void;
	getSerializedContent: () => string;
	getMarkdown: () => string;
	focus: () => void;
	insertLink: (href: string, text: string) => void;
	setTheme: (isLight: boolean) => void;
}

function readVsmmBlocks(raw: string): PartialBlock[] {
	const trimmed = raw.trim();
	if (!trimmed) {
		return [{ type: 'paragraph' }];
	}
	const parsed = JSON.parse(trimmed) as { version?: number; blocks?: PartialBlock[] };
	if (parsed && Array.isArray(parsed.blocks) && parsed.blocks.length > 0) {
		return parsed.blocks;
	}
	return [{ type: 'paragraph' }];
}

function writeVsmmBlocks(blocks: unknown[]): string {
	return `${JSON.stringify({ version: 1, blocks }, null, '\t')}\n`;
}

function filterMenuItems(items: DefaultReactSuggestionItem[], query: string): DefaultReactSuggestionItem[] {
	const needle = query.trim().toLowerCase();
	if (!needle) return items;
	return items.filter(item =>
		item.title.toLowerCase().includes(needle)
		|| (item.subtext?.toLowerCase().includes(needle) ?? false)
		|| (item.aliases?.some(alias => alias.toLowerCase().includes(needle)) ?? false)
	);
}

function LinkIcon() {
	return (
		<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
			<path d="M6.75 9.25 9.25 6.75" />
			<path d="M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11" />
			<path d="M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5" />
		</svg>
	);
}

function blocksToPlainText(blocks: any[], depth = 0): string {
	const lines: string[] = [];
	const indent = '  '.repeat(depth);
	let num = 0;
	const inlineText = (content: any): string => {
		if (!content) return '';
		if (typeof content === 'string') return content;
		if (Array.isArray(content)) {
			return content.map(item => {
				if (!item) return '';
				if (typeof item === 'string') return item;
				if (item.type === 'text') return item.text || '';
				if (item.type === 'link') return inlineText(item.content) || item.href || '';
				return item.text || '';
			}).join('');
		}
		if (content.type === 'tableContent' && Array.isArray(content.rows)) {
			return content.rows
				.map((r: any) => (r.cells || []).map((c: any) => inlineText(Array.isArray(c) ? c : c?.content)).join('\t'))
				.join('\n');
		}
		return '';
	};
	for (const b of blocks || []) {
		if (!b) continue;
		if (b.type !== 'numberedListItem') num = 0;
		if (b.type === 'bulletListItem') {
			lines.push(`${indent}• ${inlineText(b.content)}`);
		} else if (b.type === 'numberedListItem') {
			num += 1;
			lines.push(`${indent}${num}. ${inlineText(b.content)}`);
		} else if (b.type === 'checkListItem') {
			lines.push(`${indent}${b.props?.checked ? '☑' : '☐'} ${inlineText(b.content)}`);
		} else if (b.type === 'divider') {
			lines.push(`${indent}---`);
		} else {
			lines.push(`${indent}${inlineText(b.content)}`);
		}
		if (Array.isArray(b.children) && b.children.length) {
			lines.push(blocksToPlainText(b.children, depth + 1));
		}
	}
	return lines.join('\n');
}

const interactiveSelector = [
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
	'select'
].join(', ');

const VsmmBlockNoteComponent = forwardRef<EditorHandle, { callbacks: MountCallbacks; initialLight: boolean }>(
	function VsmmBlockNoteComponent({ callbacks, initialLight }, ref) {
		const { schema, dialog, showSize } = useImageSizing(imageLabels);
		const [isLight, setIsLight] = useState(initialLight);
		const containerRef = useRef<HTMLDivElement | null>(null);
		const metaRef = useRef<{
			noteId: string;
			name: string;
			legacyMarkdown: boolean;
			loading: boolean;
			serialized: string;
			crlf: boolean;
		}>({
			noteId: '',
			name: '',
			legacyMarkdown: false,
			loading: false,
			serialized: '',
			crlf: false
		});

		const editor = useCreateBlockNote({
			schema,
			dictionary: ko,
			...imageOptions(callbacks.saveImage, callbacks.readImage, callbacks.imageError),
			...imageInsertion(() => !metaRef.current.legacyMarkdown, callbacks.imageError)
		});

		function serializeCurrent(): string {
			const value = metaRef.current.legacyMarkdown
				? editor.blocksToMarkdownLossy()
				: writeVsmmBlocks(editor.document as unknown[]);
			return metaRef.current.crlf ? value.replace(/\r?\n/g, '\r\n') : value;
		}

		useImperativeHandle(ref, () => ({
			loadNote(note: NotePayload) {
				const legacyMarkdown = note.extension.toLowerCase() !== '.vsmm';
				metaRef.current.noteId = note.id;
				metaRef.current.name = note.name;
				metaRef.current.legacyMarkdown = legacyMarkdown;
				metaRef.current.crlf = note.content.includes('\r\n');
				metaRef.current.loading = true;
				try {
					let blocks: PartialBlock[];
					if (legacyMarkdown) {
						blocks = editor.tryParseMarkdownToBlocks(note.content || '');
					} else {
						try {
							blocks = readVsmmBlocks(note.content);
						} catch {
							blocks = editor.tryParseMarkdownToBlocks(note.content || '');
						}
					}
					editor.replaceBlocks(editor.document, blocks.length ? blocks : [{ type: 'paragraph' }]);
					metaRef.current.serialized = serializeCurrent();
				} finally {
					metaRef.current.loading = false;
				}
			},
			getSerializedContent() {
				return serializeCurrent();
			},
			getMarkdown() {
				return editor.blocksToMarkdownLossy();
			},
			focus() {
				editor.focus();
			},
			insertLink(href: string, text: string) {
				editor.focus();
				editor.createLink(href, text);
			},
			setTheme(light: boolean) {
				setIsLight(light);
			}
		}), [editor]);

		function handleChange() {
			if (metaRef.current.loading || !metaRef.current.noteId) return;
			const next = serializeCurrent();
			if (next !== metaRef.current.serialized) {
				metaRef.current.serialized = next;
				callbacks.onChange?.(next);
			}
		}

		async function getSlashMenuItems(query: string): Promise<DefaultReactSuggestionItem[]> {
			const noteLinkItem: DefaultReactSuggestionItem = {
				title: '노트 링크',
				subtext: '다른 메모로 이동하는 링크 삽입',
				group: 'VSMM',
				aliases: ['note', 'link', 'hyperlink', 'page', '노트', '링크', '하이퍼링크', '메모'],
				badge: 'Ctrl+Shift+L',
				icon: <LinkIcon />,
				onItemClick: () => callbacks.onPickNoteLink?.()
			};
			const defaults = imageMenuItems(editor, !metaRef.current.legacyMarkdown, '이미지 블록', callbacks.imageError);
			return filterMenuItems([noteLinkItem, ...defaults], query);
		}

		useEffect(() => {
			const rootEl = containerRef.current;
			if (!rootEl) return;

			const onKeyDown = (event: KeyboardEvent) => {
				const mod = event.metaKey || event.ctrlKey;
				if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
					event.preventDefault();
					event.stopPropagation();
					callbacks.onSave?.();
				} else if (mod && event.shiftKey && !event.altKey && event.key.toLowerCase() === 'l') {
					event.preventDefault();
					event.stopPropagation();
					callbacks.onPickNoteLink?.();
				} else if (!mod && !event.altKey && !event.shiftKey && event.key === 'F2') {
					event.preventDefault();
					event.stopPropagation();
					callbacks.onFocusRename?.();
				}
			};

			const onClick = (event: MouseEvent) => {
				const target = event.target instanceof Element ? event.target : null;
				const anchor = target?.closest<HTMLAnchorElement>('a[href]');
				if (anchor) {
					const href = anchor.getAttribute('href') || '';
					if (href.startsWith('#vsmm-note/')) {
						event.preventDefault();
						event.stopPropagation();
						callbacks.onOpenNoteLink?.(href.slice('#vsmm-note/'.length));
						return;
					}
					if ((event.ctrlKey || event.metaKey) && /^(?:https?:\/\/|mailto:)/i.test(href)) {
						event.preventDefault();
						event.stopPropagation();
						callbacks.onOpenExternal?.(href);
						return;
					}
				}

				// Click below the last block inserts empty lines just like vs Hoon VSMM
				if (event.button !== 0 || event.defaultPrevented || !target || target.closest(interactiveSelector)) {
					return;
				}
				const sel = window.getSelection();
				if (sel && !sel.isCollapsed) return;
				const blocks = editor.document;
				if (!blocks.length) {
					editor.focus();
					return;
				}
				const outers = Array.from(rootEl.querySelectorAll<HTMLElement>('.bn-editor > .bn-block-group > .bn-block-outer'));
				if (!outers.length) {
					editor.focus();
					return;
				}
				const lastRect = outers[outers.length - 1].getBoundingClientRect();
				if (event.clientY > lastRect.bottom + 4) {
					const linesToAdd = Math.max(1, Math.min(40, Math.ceil((event.clientY - lastRect.bottom) / 28)));
					const inserted = editor.insertBlocks(
						Array.from({ length: linesToAdd }, () => ({ type: 'paragraph', content: [] } as PartialBlock)),
						blocks[blocks.length - 1],
						'after'
					);
					const lastInserted = inserted[inserted.length - 1];
					if (lastInserted) editor.setTextCursorPosition(lastInserted, 'end');
					editor.focus();
				}
			};

			let pendingPlain: string | undefined;
			const extractSelectedPlainText = (): string | undefined => {
				try {
					const view = editor.prosemirrorView;
					const { selection, doc } = view.state;
					if (selection.empty) return undefined;
					if (selection.$from.sameParent(selection.$to) && selection.$from.parent.isTextblock) {
						return doc.textBetween(selection.from, selection.to, '\n', '\n');
					}
					const cut = editor.getSelectionCutBlocks();
					if (cut.blocks.length > 0) return blocksToPlainText(cut.blocks);
					return doc.textBetween(selection.from, selection.to, '\n', '\n');
				} catch {
					return undefined;
				}
			};
			const onBeforeCopy = () => { pendingPlain = extractSelectedPlainText(); };
			const onAfterCopy = (e: ClipboardEvent) => {
				const text = pendingPlain;
				pendingPlain = undefined;
				if (text !== undefined && e.clipboardData) {
					e.clipboardData.setData('text/plain', text);
				}
			};

			rootEl.addEventListener('keydown', onKeyDown, true);
			rootEl.addEventListener('click', onClick, true);
			rootEl.addEventListener('copy', onBeforeCopy, true);
			rootEl.addEventListener('cut', onBeforeCopy, true);
			rootEl.addEventListener('copy', onAfterCopy, false);
			rootEl.addEventListener('cut', onAfterCopy, false);
			return () => {
				rootEl.removeEventListener('keydown', onKeyDown, true);
				rootEl.removeEventListener('click', onClick, true);
				rootEl.removeEventListener('copy', onBeforeCopy, true);
				rootEl.removeEventListener('cut', onBeforeCopy, true);
				rootEl.removeEventListener('copy', onAfterCopy, false);
				rootEl.removeEventListener('cut', onAfterCopy, false);
			};
		}, [editor, callbacks]);

		return (
			<div ref={containerRef} className="htools-bn-surface">
				<BlockNoteView
					editor={editor}
					theme={isLight ? 'light' : 'dark'}
					onChange={handleChange}
					formattingToolbar={false} slashMenu={false}
				>
					{dialog}
					<FormattingToolbarController formattingToolbar={() => <ImageToolbar editor={editor} showSize={showSize} labels={metaRef.current.legacyMarkdown ? undefined : imageLabels} />} />
					<SuggestionMenuController triggerCharacter="/" getItems={getSlashMenuItems} />
				</BlockNoteView>
			</div>
		);
	}
);

export function mount(container: HTMLElement, callbacks: MountCallbacks, initialLight = true) {
	const refObj: { current: EditorHandle | null } = { current: null };
	const root: Root = createRoot(container);
	root.render(
		<VsmmBlockNoteComponent
			ref={instance => { refObj.current = instance; }}
			callbacks={callbacks}
			initialLight={initialLight}
		/>
	);
	return {
		loadNote(note: NotePayload) {
			const tryLoad = () => {
				if (refObj.current) refObj.current.loadNote(note);
				else requestAnimationFrame(tryLoad);
			};
			tryLoad();
		},
		getSerializedContent() {
			return refObj.current ? refObj.current.getSerializedContent() : '';
		},
		getMarkdown() {
			return refObj.current ? refObj.current.getMarkdown() : '';
		},
		focus() {
			refObj.current?.focus();
		},
		insertLink(href: string, text: string) {
			refObj.current?.insertLink(href, text);
		},
		setTheme(isLight: boolean) {
			refObj.current?.setTheme(isLight);
		},
		destroy() {
			root.unmount();
		}
	};
}

declare global {
	interface Window {
		HtoolsBlockNote?: { mount: typeof mount };
	}
}

window.HtoolsBlockNote = { mount };
