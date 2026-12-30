import { imageOptions } from '../../extensions/vshoon-vsmm/webview/images';
import { imageInsertion, imageMenuItems } from '../../extensions/vshoon-vsmm/webview/insertImage';
import { useImageSizing, ImageToolbar, type ImageEditor, type PartialBlock } from '../../extensions/vshoon-vsmm/webview/inlineImage';
import { BlockNoteSchema, defaultInlineContentSpecs, insertOrUpdateBlockForSlashMenu } from '@blocknote/core';
import { ko } from '@blocknote/core/locales';
import { BlockNoteView } from '@blocknote/mantine';
import {
	FormattingToolbarController,
	SuggestionMenuController,
	useCreateBlockNote,
	type DefaultReactSuggestionItem
} from '@blocknote/react';
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { BellIcon, createReminderInlineContent, legacyReminderId, ReminderFormattingToolbar, reminderHref, reminderLink, type ReminderActions } from './vsmmReminder';
import '@blocknote/mantine/style.css';

const imageLabels = {
	size: '이미지 크기', width: '너비 (px)', height: '높이 (px)', original: '원본 크기', ratio: '원본 비율 유지', apply: '적용', cancel: '취소',
	inline: '글자처럼 취급', block: '독립 블록', insert: '인라인 이미지', smaller: '이미지 축소', larger: '이미지 확대'
};

function newReminderId(): string {
	return Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
}

function reminderInline(reminderId = newReminderId()) {
	return { type: 'vsmmReminder', props: { reminderId } } as const;
}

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
	reminder: ReminderActions;
}

interface EditorHandle {
	loadNote: (note: NotePayload) => void;
	getSerializedContent: () => string;
	getMarkdown: () => string;
	focus: () => void;
	insertLink: (href: string, text: string) => void;
	setTheme: (isLight: boolean) => void;
}

function restoreReminderLink(value: unknown): unknown {
	if (value && typeof value === 'object' && 'type' in value && value.type === 'link'
		&& 'href' in value && typeof value.href === 'string') {
		if (value.href === reminderLink) {
			return reminderInline(legacyReminderId);
		}
		const id = value.href.slice(reminderLink.length + 1);
		if (value.href.startsWith(`${reminderLink}/`) && /^[a-f0-9]{32}$/.test(id)) {
			return reminderInline(id);
		}
	}
	return value;
}

/** Keeps the reminder before the note text, so it reads as icon, text, date. */
function placeRemindersFirst<T>(content: T[]): T[] {
	const isReminder = (item: T) => !!item && typeof item === 'object' && 'type' in item && item.type === 'vsmmReminder';
	return [...content.filter(isReminder), ...content.filter(item => !isReminder(item))];
}

function readVsmmBlocks(raw: string): PartialBlock[] {
	const trimmed = raw.trim();
	if (!trimmed) {
		return [{ type: 'paragraph' }];
	}
	const parsed = JSON.parse(trimmed, (_key, value) => restoreReminderLink(value)) as { version?: number; blocks?: PartialBlock[] };
	if (parsed && Array.isArray(parsed.blocks) && parsed.blocks.length > 0) {
		return parsed.blocks;
	}
	return [{ type: 'paragraph' }];
}

function writeVsmmBlocks(blocks: unknown[]): string {
	// A standard link keeps the note readable in other VSMM editors.
	return `${JSON.stringify({ version: 1, blocks }, (_key, value) => value?.type === 'vsmmReminder' ? {
		type: 'link', href: reminderHref(value.props.reminderId), content: [{ type: 'text', text: '알림', styles: {} }]
	} : value, '\t')}\n`;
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
		const editorSchema = useMemo(() => BlockNoteSchema.create({
			inlineContentSpecs: { ...defaultInlineContentSpecs, ...schema.inlineContentSpecs, vsmmReminder: createReminderInlineContent(callbacks.reminder) }
		}), [schema, callbacks.reminder]);
		const [isLight, setIsLight] = useState(initialLight);
		const containerRef = useRef<HTMLDivElement | null>(null);
		const metaRef = useRef<{
			noteId: string;
			loadedNote?: NotePayload;
			name: string;
			legacyMarkdown: boolean;
			loading: boolean;
			serialized: string;
			crlf: boolean;
			reminderIds: Set<string>;
		}>({
			noteId: '',
			name: '',
			legacyMarkdown: false,
			loading: false,
			serialized: '',
			crlf: false,
			reminderIds: new Set()
		});

		const editor = useCreateBlockNote({
			schema: editorSchema,
			dictionary: ko,
			...imageOptions(callbacks.saveImage, callbacks.readImage, callbacks.imageError),
			...imageInsertion(() => !metaRef.current.legacyMarkdown, callbacks.imageError)
		});
		// The shared image controls use the default blocks and inline images from this schema.
		const imageEditor = editor as unknown as ImageEditor;
		type EditorBlock = typeof editorSchema.PartialBlock;

		function restoreReminders(blocks: EditorBlock[]): EditorBlock[] {
			return blocks.map(block => {
				const children = block.children && restoreReminders(block.children);
				const content = 'content' in block ? block.content : undefined;
				if (Array.isArray(content)) {
					return { ...block, children, content: placeRemindersFirst(content.map(restoreReminderLink)) } as EditorBlock;
				}
				return { ...block, children };
			});
		}

		function hasReminder(block: typeof editorSchema.Block) {
			return Array.isArray(block.content) && block.content.some(item => item.type === 'vsmmReminder');
		}

		function collectReminderIds() {
			const ids = new Set<string>();
			const duplicates: [number, string][] = [];
			editor.prosemirrorState.doc.descendants((node, position) => {
				if (node.type.name !== 'vsmmReminder') return;
				let id = node.attrs.reminderId as string;
				if (ids.has(id)) {
					id = newReminderId();
					duplicates.push([position, id]);
				}
				ids.add(id);
			});
			if (duplicates.length) {
				const loading = metaRef.current.loading;
				metaRef.current.loading = true;
				try {
					editor.transact(tr => {
						tr.setMeta('addToHistory', false);
						for (const [position, id] of duplicates) {
							tr.setNodeAttribute(position, 'reminderId', id);
						}
					});
				} finally {
					metaRef.current.loading = loading;
				}
			}
			return ids;
		}

		function focusReminderCalendar(id: string) {
			requestAnimationFrame(() => {
				containerRef.current?.querySelector<HTMLButtonElement>(`[data-id="${CSS.escape(id)}"] .vsmm-reminder-calendar`)?.focus();
			});
		}

		function convertToReminder(id: string) {
			const target = editor.getBlock(id);
			if (!target || !Array.isArray(target.content)) return;
			if (!hasReminder(target)) {
				editor.updateBlock(target.id, { type: 'paragraph', content: [reminderInline(), ...target.content] });
			}
			focusReminderCalendar(target.id);
		}

		function serializeCurrent(): string {
			const value = metaRef.current.legacyMarkdown
				? editor.blocksToMarkdownLossy()
				: writeVsmmBlocks(editor.document);
			return metaRef.current.crlf ? value.replace(/\r?\n/g, '\r\n') : value;
		}

		useImperativeHandle(ref, () => ({
			loadNote(note: NotePayload) {
				const legacyMarkdown = note.extension.toLowerCase() !== '.vsmm';
				metaRef.current.loadedNote = note;
				metaRef.current.noteId = note.id;
				metaRef.current.name = note.name;
				metaRef.current.legacyMarkdown = legacyMarkdown;
				metaRef.current.crlf = note.content.includes('\r\n');
				metaRef.current.loading = true;
				try {
					let blocks: EditorBlock[];
					if (legacyMarkdown) {
						blocks = editor.tryParseMarkdownToBlocks(note.content || '');
					} else {
						try {
							blocks = readVsmmBlocks(note.content);
						} catch {
							blocks = editor.tryParseMarkdownToBlocks(note.content || '');
						}
					}
					editor.replaceBlocks(editor.document, blocks.length ? restoreReminders(blocks) : [{ type: 'paragraph' }]);
					metaRef.current.reminderIds = collectReminderIds();
					metaRef.current.serialized = serializeCurrent();
				} finally {
					metaRef.current.loading = false;
				}
				if (!metaRef.current.reminderIds.has(legacyReminderId)) {
					void callbacks.reminder.read(legacyReminderId).then(dueAt => {
						if (dueAt !== null && metaRef.current.loadedNote === note && containerRef.current?.isConnected && !metaRef.current.reminderIds.has(legacyReminderId)) {
							const paragraph = editor.document.find(block => block.type === 'paragraph' && !hasReminder(block));
							const marker = reminderInline(legacyReminderId);
							if (paragraph?.type === 'paragraph') {
								editor.updateBlock(paragraph, { content: [marker, ...paragraph.content] });
							} else {
								editor.insertBlocks([{ type: 'paragraph', content: [marker] }], editor.document[0], 'after');
							}
						}
					}, callbacks.reminder.reportError);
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
			const previousIds = metaRef.current.reminderIds;
			metaRef.current.reminderIds = collectReminderIds();
			for (const id of previousIds) {
				if (!metaRef.current.reminderIds.has(id)) {
					void callbacks.reminder.save(id, null).catch(callbacks.reminder.reportError);
				}
			}
			const next = serializeCurrent();
			if (next !== metaRef.current.serialized) {
				metaRef.current.serialized = next;
				callbacks.onChange?.(next);
			}
		}

		async function getSlashMenuItems(query: string): Promise<DefaultReactSuggestionItem[]> {
			const reminderItem: DefaultReactSuggestionItem = {
				title: '알림',
				subtext: '메모에 알림 날짜와 시간 추가',
				group: 'VSMM',
				aliases: ['reminder', 'schedule', '알림', '예약'],
				icon: <BellIcon />,
				onItemClick: () => {
					const current = editor.getTextCursorPosition().block;
					if (hasReminder(current)) {
						focusReminderCalendar(current.id);
						return;
					}
					const paragraph = current.type === 'paragraph' ? current : insertOrUpdateBlockForSlashMenu(editor, { type: 'paragraph' });
					const text = Array.isArray(paragraph.content) ? paragraph.content : [];
					editor.updateBlock(paragraph.id, { type: 'paragraph', content: [reminderInline(), ...text] });
					editor.setTextCursorPosition(paragraph.id, 'end');
				}
			};
			const noteLinkItem: DefaultReactSuggestionItem = {
				title: '노트 링크',
				subtext: '다른 메모로 이동하는 링크 삽입',
				group: 'VSMM',
				aliases: ['note', 'link', 'hyperlink', 'page', '노트', '링크', '하이퍼링크', '메모'],
				badge: 'Ctrl+Shift+L',
				icon: <LinkIcon />,
				onItemClick: () => callbacks.onPickNoteLink?.()
			};
			const defaults = imageMenuItems(imageEditor, !metaRef.current.legacyMarkdown, '이미지 블록', callbacks.imageError);
			return filterMenuItems([reminderItem, noteLinkItem, ...defaults], query);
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
					<FormattingToolbarController formattingToolbar={() => <ReminderFormattingToolbar onReminder={convertToReminder}>
						<ImageToolbar editor={imageEditor} showSize={showSize} labels={metaRef.current.legacyMarkdown ? undefined : imageLabels} />
					</ReminderFormattingToolbar>} />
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
