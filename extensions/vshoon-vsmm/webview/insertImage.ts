/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createExtension } from '@blocknote/core';
import { getDefaultReactSlashMenuItems } from '@blocknote/react';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { imageSize } from '../src/imageSize';
import { imageFileTypes, supportedImage } from './images';
import type { ImageEditor } from './inlineImage';

const defaultImageHeight = 500;
const anchorKey = new PluginKey<ReadonlyMap<symbol, number>>('vsmmImageInsertion');
interface AnchorUpdate {
	readonly id: symbol;
	readonly pos?: number;
}

const anchors = new Plugin({
	key: anchorKey,
	state: {
		init: () => new Map<symbol, number>(),
		apply(tr, current) {
			const update = tr.getMeta(anchorKey) as AnchorUpdate | undefined;
			if (!tr.docChanged && !update) {
				return current;
			}
			const next = new Map<symbol, number>();
			for (const [id, pos] of current) {
				const mapped = tr.mapping.mapResult(pos);
				if (!mapped.deletedAcross && id !== update?.id) {
					next.set(id, mapped.pos);
				}
			}
			if (update?.pos !== undefined) {
				next.set(update.id, update.pos);
			}
			return next;
		}
	}
});

function canInsertAt(editor: ImageEditor, pos: number): boolean {
	const point = editor.prosemirrorState.doc.resolve(pos);
	const index = point.index();
	return point.parent.inlineContent && point.parent.canReplaceWith(index, index, editor.pmSchema.nodes.inlineImage);
}

/** Map the original cursor through edits while the file is being selected or uploaded. */
function prepareInsert(editor: ImageEditor, pos: number, report: () => void) {
	const id = Symbol();
	const view = editor.prosemirrorView;
	editor.transact(tr => tr.setMeta(anchorKey, { id, pos }));
	const removeAnchor = () => {
		if (!view.isDestroyed && anchorKey.getState(view.state)?.has(id)) {
			editor.transact(tr => tr.setMeta(anchorKey, { id }));
		}
	};
	return {
		cancel: removeAnchor,
		async insert(files: readonly File[]) {
			try {
				for (const file of files) {
					if (view.isDestroyed || !anchorKey.getState(view.state)?.has(id)) {
						return;
					}
					if (!supportedImage(file)) {
						report();
						continue;
					}
					let previewWidth: number;
					try {
						const bitmap = await createImageBitmap(file);
						const size = imageSize('height', defaultImageHeight, bitmap.width, bitmap.height);
						bitmap.close();
						previewWidth = Math.max(1, Math.min(size.maxWidth, size.width));
					} catch {
						report();
						continue;
					}
					const url = await editor.uploadFile?.(file);
					if (typeof url !== 'string' || view.isDestroyed || !editor.isEditable) {
						continue;
					}
					const target = anchorKey.getState(view.state)?.get(id);
					if (target === undefined || !canInsertAt(editor, target)) {
						return;
					}
					const image = editor.pmSchema.nodes.inlineImage.create({ url, name: file.name, previewWidth });
					editor.transact(tr => {
						const moveCursor = tr.selection.empty && tr.selection.from === target;
						tr.insert(target, image);
						if (moveCursor) {
							tr.setSelection(TextSelection.create(tr.doc, target + image.nodeSize)).scrollIntoView();
						}
					});
				}
			} finally {
				removeAnchor();
			}
		}
	};
}

function imageFiles(transfer: DataTransfer | null): File[] {
	const files = Array.from(transfer?.files ?? []);
	return files.every(file => file.type.startsWith('image/')) ? files : [];
}

export function imageInsertion(enabled: () => boolean, report: () => void) {
	return {
		pasteHandler: ({ event, editor, defaultPasteHandler }: {
			event: ClipboardEvent; editor: ImageEditor; defaultPasteHandler: () => boolean | undefined;
		}) => {
			const files = imageFiles(event.clipboardData);
			const pos = editor.prosemirrorState.selection.from;
			if (enabled() && files.length && !event.clipboardData?.types.includes('blocknote/html') && canInsertAt(editor, pos)) {
				void prepareInsert(editor, pos, report).insert(files);
				return true;
			}
			return defaultPasteHandler();
		},
		extensions: [createExtension(({ editor }: { editor: ImageEditor }) => ({
			key: 'vsmmInlineImageFiles',
			prosemirrorPlugins: [anchors],
			mount({ dom, signal }) {
				dom.addEventListener('drop', event => {
					const files = imageFiles(event.dataTransfer);
					if (!enabled() || !editor.isEditable || !files.length) {
						return;
					}
					const point = editor.prosemirrorView.posAtCoords({ left: event.clientX, top: event.clientY });
					if (point && canInsertAt(editor, point.pos)) {
						event.preventDefault();
						event.stopImmediatePropagation();
						void prepareInsert(editor, point.pos, report).insert(files);
					}
				}, { capture: true, signal });
			}
		}))()]
	};
}

export function imageMenuItems(editor: ImageEditor, enabled: boolean, blockLabel: string, report: () => void) {
	return getDefaultReactSlashMenuItems(editor).flatMap(item => {
		if (!enabled || !('key' in item) || item.key !== 'image' || !canInsertAt(editor, editor.prosemirrorState.selection.from)) {
			return [item];
		}
		return [{
			...item,
			aliases: [...item.aliases ?? [], 'inline', '인라인', '글자처럼'],
			onItemClick: () => {
				const pos = editor.prosemirrorState.selection.from;
				if (!canInsertAt(editor, pos)) {
					return;
				}
				const operation = prepareInsert(editor, pos, report);
				const input = document.createElement('input');
				input.type = 'file';
				input.accept = imageFileTypes;
				input.multiple = true;
				input.onchange = () => void operation.insert(Array.from(input.files ?? []));
				input.oncancel = operation.cancel;
				input.click();
			}
		}, { ...item, title: blockLabel, aliases: ['block image', '이미지 블록', 'url'] }];
	});
}
