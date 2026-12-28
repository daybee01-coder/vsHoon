/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { BlockNoteSchema, blockToNode, defaultInlineContentSpecs, getNearestBlockPos, getNodeById } from '@blocknote/core';
import { createReactInlineContentSpec, FormattingToolbar, getFormattingToolbarItems, useEditorState } from '@blocknote/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { imageSize } from '../src/imageSize';
import './inlineImage.css';

interface ImageLabels {
	size: string;
	width: string;
	height: string;
	original: string;
	ratio: string;
	apply: string;
	cancel: string;
	inline: string;
	block: string;
	insert: string;
	smaller: string;
	larger: string;
}

interface SizeTarget {
	image: HTMLImageElement;
	width?: number;
	apply: (width: number) => void;
}

type ShowSize = (target: SizeTarget) => void;

export function useImageSizing(labels: ImageLabels) {
	const [target, showSize] = useState<SizeTarget>();
	const schema = useMemo(() => createImageSchema(labels, showSize), [labels]);
	const dialog = target && <SizeDialog target={target} labels={labels} close={() => showSize(undefined)} />;
	return { schema, dialog, showSize };
}

function SizeDialog({ target, labels, close }: { target: SizeTarget; labels: ImageLabels; close: () => void }) {
	const ref = useRef<HTMLDialogElement>(null);
	const { naturalWidth, naturalHeight } = target.image;
	const [axis, setAxis] = useState<'width' | 'height'>('width');
	const [value, setValue] = useState(String(target.width || target.image.width || naturalWidth));
	const { width, height, maxWidth, maxHeight, valid } = imageSize(axis, Number(value), naturalWidth, naturalHeight);
	useEffect(() => {
		const dialog = ref.current!;
		dialog.showModal();
		dialog.querySelector('input')?.select();
		return () => dialog.close();
	}, []);

	return <dialog ref={ref} className="vsmm-size-dialog" aria-label={labels.size} onCancel={close}>
		<form onSubmit={event => {
			event.preventDefault();
			if (valid) {
				if (target.image.isConnected) {
					target.apply(width);
				}
				close();
			}
		}}>
			<strong>{labels.size}</strong>
			<div className="vsmm-size-fields">
				{(['width', 'height'] as const).map(field => <label key={field}>
					{labels[field]}
					<input type="number" required min={1} max={field === 'width' ? maxWidth : maxHeight}
						value={axis === field ? value : value ? (field === 'width' ? width : height) : ''}
						onChange={event => {
							setAxis(field);
							setValue(event.target.value);
						}} />
				</label>)}
			</div>
			<div>{labels.ratio} · {naturalWidth} × {naturalHeight}</div>
			<footer>
				<button type="button" onClick={() => {
					setAxis('width');
					setValue(String(naturalWidth));
				}}>{labels.original}</button>
				<button type="button" onClick={close}>{labels.cancel}</button>
				<button type="submit" disabled={!valid}>{labels.apply}</button>
			</footer>
		</form>
	</dialog>;
}

function createImageSchema(labels: ImageLabels, showSize: ShowSize) {
	const inlineImage = createReactInlineContentSpec({
		type: 'inlineImage',
		propSchema: {
			url: { default: '' },
			name: { default: '' },
			caption: { default: '' },
			previewWidth: { default: 120 },
			textAlignment: { default: 'left' },
			backgroundColor: { default: 'default' }
		},
		content: 'none'
	}, {
		meta: { draggable: true },
		toExternalHTML: ({ inlineContent: { props } }) =>
			<img src={props.url} alt={props.caption || props.name} width={props.previewWidth} />,
		render: function InlineImage({ editor, inlineContent: { props }, updateInlineContent }) {
			const [src, setSrc] = useState<string>();
			const [open, setOpen] = useState(false);
			const anchor = useRef<HTMLButtonElement>(null);
			const preview = useRef<HTMLImageElement>(null);
			useEffect(() => {
				let active = true;
				setSrc(undefined);
				void editor.resolveFileUrl?.(props.url).then(value => {
					if (active) {
						setSrc(value);
					}
				}, () => undefined);
				return () => { active = false; };
			}, [editor, props.url]);

			function resize(factor: number): void {
				const previewWidth = Math.max(1, Math.min(Math.max(16384, preview.current?.naturalWidth ?? 0), Math.round(props.previewWidth * factor)));
				updateInlineContent({ type: 'inlineImage', props: { ...props, previewWidth } });
			}

			function detach(): void {
				if (!anchor.current || !editor.isEditable) {
					return;
				}
				const pos = editor.prosemirrorView.posAtDOM(anchor.current, 0);
				editor.transact(tr => {
					const point = tr.doc.resolve(pos);
					if (point.nodeAfter?.type.name !== 'inlineImage') {
						return;
					}
					const { node, posBeforeNode } = getNearestBlockPos(tr.doc, pos);
					const image = blockToNode({ type: 'image', props: { ...props, showPreview: true } }, editor.pmSchema);
					if (point.parent !== node.firstChild) {
						// Keep table cells intact and move the image immediately after the table.
						tr.insert(posBeforeNode + node.nodeSize, image).delete(pos, pos + 1);
						return;
					}
					const left = point.parent.cut(0, point.parentOffset);
					const right = point.parent.cut(point.parentOffset + 1);
					const blocks = [];
					if (left.content.size || node.childCount > 1 || point.parent.type.name !== 'paragraph') {
						blocks.push(node.copy(node.content.replaceChild(0, left)));
					}
					blocks.push(image);
					if (right.content.size) {
						const paragraph = editor.pmSchema.nodes.paragraph.create(null, right.content);
						blocks.push(node.type.create(null, paragraph));
					}
					tr.replaceWith(posBeforeNode, posBeforeNode + node.nodeSize, blocks);
				});
				editor.focus();
			}

			return <span className="vsmm-inline" contentEditable={false}
				onBlur={event => {
					if (!event.currentTarget.contains(event.relatedTarget)) {
						setOpen(false);
					}
				}}
				onKeyDown={event => {
					if (event.key === 'Escape') {
						setOpen(false);
						editor.focus();
					}
				}}>
				<button ref={anchor} type="button" className="vsmm-inline-image" aria-expanded={open}
					data-drag-handle draggable={editor.isEditable}
					onClick={() => setOpen(!open)} disabled={!editor.isEditable}>
					<img ref={preview} src={src} alt={props.caption || props.name || labels.insert} title={props.caption || props.name}
						draggable={false} width={props.previewWidth} />
				</button>
				{open && <span className="vsmm-inline-menu">
					<button type="button" aria-label={labels.smaller} onClick={() => resize(0.8)}>−</button>
					<button type="button" aria-label={labels.larger} onClick={() => resize(1.25)}>+</button>
					<button type="button" onClick={() => {
						const image = preview.current;
						if (image?.naturalWidth) {
							showSize({ image, width: props.previewWidth, apply: previewWidth => {
								updateInlineContent({ type: 'inlineImage', props: { ...props, previewWidth } });
							} });
						}
					}}>{labels.size}</button>
					<button type="button" onClick={detach}>{labels.block}</button>
				</span>}
			</span>;
		}
	});
	return BlockNoteSchema.create({ inlineContentSpecs: { ...defaultInlineContentSpecs, inlineImage } });
}

export type ImageEditor = ReturnType<typeof createImageSchema>['BlockNoteEditor'];
export type PartialBlock = ReturnType<typeof createImageSchema>['PartialBlock'];

export function ImageToolbar({ editor, labels, showSize }: { editor: ImageEditor; labels?: ImageLabels; showSize: ShowSize }) {
	const image = useEditorState({
		editor,
		selector: () => {
			const blocks = editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
			const block = blocks[0];
			return blocks.length === 1 && block.type === 'image' && block.props.url ? block : undefined;
		}
	});
	return <FormattingToolbar>
		{labels && image?.props.showPreview && <button type="button" className="vsmm-inline-toggle" onClick={() => {
			const view = editor.prosemirrorView;
			const block = getNodeById(image.id, view.state.doc);
			const element = block && view.nodeDOM(block.posBeforeNode + 1);
			const preview = element instanceof Element && element.querySelector('img');
			if (preview && preview.naturalWidth) {
				showSize({ image: preview, width: image.props.previewWidth, apply: previewWidth => {
					editor.updateBlock(image.id, { props: { previewWidth } });
				} });
			}
		}}>{labels.size}</button>}
		{labels && image && <button type="button" className="vsmm-inline-toggle" onClick={() => {
			const { url, name, caption, previewWidth, textAlignment, backgroundColor } = image.props;
			const props = { url, name, caption, previewWidth: previewWidth ?? 120, textAlignment, backgroundColor };
			editor.updateBlock(image.id, { type: 'paragraph', content: [{ type: 'inlineImage', props }] });
			editor.setTextCursorPosition(image.id, 'end');
			editor.focus();
		}}>{labels.inline}</button>}
		{getFormattingToolbarItems()}
	</FormattingToolbar>;
}
