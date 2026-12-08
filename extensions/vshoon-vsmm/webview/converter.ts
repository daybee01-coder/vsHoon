/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import DOMPurify from 'dompurify';
import { availableTargets, canConvert, convertTemplate, markdownToHtml } from '../src/converter';
import type { ConverterRequest, ConverterResponse, TemplateFormat } from '../src/protocol';
import { app, channel, labels } from './api';
import './converter.css';

interface ConverterState {
	sourceFormat: TemplateFormat;
	targetFormat: TemplateFormat;
	source: string;
	preserveAscii: boolean;
	viewMode: 'code' | 'preview';
}

interface DropdownControl {
	readonly root: HTMLElement;
	readonly setOptions: (formats: readonly TemplateFormat[], selected: TemplateFormat) => void;
	readonly close: () => void;
}

const allFormats: readonly TemplateFormat[] = ['html', 'md', 'text', 'unicode', 'json'];
const vscode = channel<ConverterRequest, ConverterState>();
const saved = vscode.getState();

let sourceFormat: TemplateFormat = saved?.sourceFormat && allFormats.includes(saved.sourceFormat) ? saved.sourceFormat : 'md';
let targetFormat: TemplateFormat = saved?.targetFormat && canConvert(sourceFormat, saved.targetFormat)
	? saved.targetFormat
	: availableTargets(sourceFormat)[0];
let source = saved?.source ?? '';
let preserveAscii = saved?.preserveAscii ?? false;
let viewMode: 'code' | 'preview' = saved?.viewMode ?? 'code';
let hasFolder = false;
let output = '';
let copyFeedbackTimer: ReturnType<typeof setTimeout> | undefined;

function formatLabel(format: TemplateFormat): string {
	return labels['format_' + format] ?? format.toUpperCase();
}

function formatPlaceholder(format: TemplateFormat): string {
	return labels['placeholder_' + format] ?? '';
}

function persist(): void {
	vscode.setState({ sourceFormat, targetFormat, source, preserveAscii, viewMode });
}

function statsText(text: string): string {
	const lines = text ? text.split(/\r?\n/).length : 0;
	return `${lines} ${labels.linesUnit} · ${text.length} ${labels.charsUnit}`;
}

function makeIcon(kind: 'swap' | 'copy' | 'save' | 'clear' | 'chevron' | 'check'): SVGSVGElement {
	const ns = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(ns, 'svg');
	svg.setAttribute('viewBox', '0 0 16 16');
	svg.setAttribute('aria-hidden', 'true');
	const add = (d: string) => {
		const path = document.createElementNS(ns, 'path');
		path.setAttribute('d', d);
		svg.append(path);
	};
	switch (kind) {
		case 'swap':
			add('M3 5.5h9.5m0 0L9.75 2.75M12.5 5.5 9.75 8.25');
			add('M13 10.5H3.5m0 0 2.75-2.75M3.5 10.5l2.75 2.75');
			break;
		case 'copy':
			add('M5.5 5.5h7a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z');
			add('M10.5 5.5v-2a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2');
			break;
		case 'save':
			add('M4 2.25h5.25L12.5 5.5v8.25a.75.75 0 0 1-.75.75h-7.5a.75.75 0 0 1-.75-.75V3a.75.75 0 0 1 .75-.75Z');
			add('M9 2.25v3.5h3.5');
			add('M8 8.25v3.5M6.25 10h3.5');
			break;
		case 'clear':
			add('M4 4l8 8M12 4l-8 8');
			break;
		case 'chevron':
			add('M4.5 6.25 8 9.75l3.5-3.5');
			break;
		case 'check':
			add('M3.5 8.25 6.5 11.25 12.5 4.75');
			break;
	}
	return svg;
}

const openDropdowns = new Set<DropdownControl>();

function createDropdown(ariaLabel: string, onSelect: (format: TemplateFormat) => void): DropdownControl {
	const root = document.createElement('div');
	root.className = 'dropdown';

	const trigger = document.createElement('button');
	trigger.type = 'button';
	trigger.className = 'dropdown-trigger';
	trigger.setAttribute('aria-haspopup', 'listbox');
	trigger.setAttribute('aria-expanded', 'false');
	trigger.setAttribute('aria-label', ariaLabel);

	const labelSpan = document.createElement('span');
	labelSpan.className = 'dropdown-label';
	const chevron = makeIcon('chevron');
	chevron.classList.add('dropdown-chevron');
	trigger.append(labelSpan, chevron);

	const menu = document.createElement('div');
	menu.className = 'dropdown-menu';
	menu.setAttribute('role', 'listbox');
	menu.setAttribute('aria-label', ariaLabel);
	menu.hidden = true;

	let isOpen = false;
	let currentOptions: readonly TemplateFormat[] = [];
	let currentSelected: TemplateFormat = 'md';

	const close = () => {
		if (!isOpen) {
			return;
		}
		isOpen = false;
		root.classList.remove('open');
		trigger.setAttribute('aria-expanded', 'false');
		menu.hidden = true;
		openDropdowns.delete(control);
	};

	const open = () => {
		for (const other of [...openDropdowns]) {
			if (other !== control) {
				other.close();
			}
		}
		isOpen = true;
		root.classList.add('open');
		trigger.setAttribute('aria-expanded', 'true');
		menu.hidden = false;
		openDropdowns.add(control);
		const activeItem = menu.querySelector<HTMLButtonElement>('.dropdown-item.selected') ?? menu.querySelector<HTMLButtonElement>('.dropdown-item');
		activeItem?.focus();
	};

	const setOptions = (formats: readonly TemplateFormat[], selected: TemplateFormat) => {
		currentOptions = formats;
		currentSelected = selected;
		labelSpan.textContent = formatLabel(selected);
		menu.replaceChildren();
		for (const format of formats) {
			const item = document.createElement('button');
			item.type = 'button';
			item.className = 'dropdown-item';
			item.classList.toggle('selected', format === selected);
			item.setAttribute('role', 'option');
			item.setAttribute('aria-selected', String(format === selected));
			item.dataset.value = format;

			const text = document.createElement('span');
			text.textContent = formatLabel(format);
			const check = makeIcon('check');
			check.classList.add('dropdown-check');
			item.append(text, check);

			item.addEventListener('click', () => {
				close();
				trigger.focus();
				if (format !== currentSelected) {
					onSelect(format);
				}
			});
			menu.append(item);
		}
	};

	trigger.addEventListener('click', event => {
		event.stopPropagation();
		if (isOpen) {
			close();
		} else {
			open();
		}
	});

	trigger.addEventListener('keydown', event => {
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Enter' || event.key === ' ') {
			event.preventDefault();
			open();
		}
	});

	menu.addEventListener('keydown', event => {
		const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('.dropdown-item'));
		const focusedIndex = items.indexOf(document.activeElement as HTMLButtonElement);
		switch (event.key) {
			case 'ArrowDown':
				event.preventDefault();
				items[(focusedIndex + 1) % items.length]?.focus();
				break;
			case 'ArrowUp':
				event.preventDefault();
				items[(focusedIndex - 1 + items.length) % items.length]?.focus();
				break;
			case 'Home':
				event.preventDefault();
				items[0]?.focus();
				break;
			case 'End':
				event.preventDefault();
				items[items.length - 1]?.focus();
				break;
			case 'Escape':
				event.preventDefault();
				close();
				trigger.focus();
				break;
			case 'Tab':
				close();
				break;
			default:
				if (currentOptions.length && event.key.length === 1) {
					const found = items.find(item => (item.textContent ?? '').toLowerCase().startsWith(event.key.toLowerCase()));
					found?.focus();
				}
				break;
		}
	});

	root.append(trigger, menu);
	const control: DropdownControl = { root, setOptions, close };
	return control;
}

document.addEventListener('click', event => {
	const target = event.target instanceof Node ? event.target : null;
	for (const dropdown of [...openDropdowns]) {
		if (!target || !dropdown.root.contains(target)) {
			dropdown.close();
		}
	}
});

const shell = document.createElement('div');
shell.className = 'converter-shell';

// Toolbar: [Source Template ▾] ⇄ [Target Template ▾] [options] ... [Copy] [Save] [Clear]
const toolbar = document.createElement('header');
toolbar.className = 'toolbar';

const templatePicker = document.createElement('div');
templatePicker.className = 'template-picker';

const sourceDropdown = createDropdown(labels.sourceTemplate, next => {
	sourceFormat = next;
	syncUI();
});

const swapBtn = document.createElement('button');
swapBtn.type = 'button';
swapBtn.className = 'tool-btn swap-btn';
swapBtn.title = labels.swap;
swapBtn.setAttribute('aria-label', labels.swap);
swapBtn.append(makeIcon('swap'));

const targetDropdown = createDropdown(labels.targetTemplate, next => {
	if (canConvert(sourceFormat, next)) {
		targetFormat = next;
		syncUI();
	}
});

templatePicker.append(sourceDropdown.root, swapBtn, targetDropdown.root);

const asciiOption = document.createElement('label');
asciiOption.className = 'option-toggle';
const asciiCheckbox = document.createElement('input');
asciiCheckbox.type = 'checkbox';
asciiCheckbox.checked = preserveAscii;
const asciiText = document.createElement('span');
asciiText.textContent = labels.preserveAscii;
asciiOption.append(asciiCheckbox, asciiText);

const spacer = document.createElement('div');
spacer.className = 'toolbar-spacer';

const copyBtn = document.createElement('button');
copyBtn.type = 'button';
copyBtn.className = 'tool-btn primary';
const copyLabel = document.createElement('span');
copyLabel.textContent = labels.copy;
copyBtn.append(makeIcon('copy'), copyLabel);

const saveNoteBtn = document.createElement('button');
saveNoteBtn.type = 'button';
saveNoteBtn.className = 'tool-btn';
saveNoteBtn.append(makeIcon('save'), Object.assign(document.createElement('span'), { textContent: labels.saveNote }));

const clearBtn = document.createElement('button');
clearBtn.type = 'button';
clearBtn.className = 'tool-btn';
clearBtn.title = labels.clear;
clearBtn.append(makeIcon('clear'), Object.assign(document.createElement('span'), { textContent: labels.clear }));

toolbar.append(templatePicker, asciiOption, spacer, copyBtn, saveNoteBtn, clearBtn);

// Panes
const panes = document.createElement('div');
panes.className = 'panes';

const inputPane = document.createElement('section');
inputPane.className = 'pane';

const inputHeader = document.createElement('div');
inputHeader.className = 'pane-header';
const inputTitle = document.createElement('span');
inputTitle.className = 'pane-title';
const inputStats = document.createElement('span');
inputStats.className = 'pane-stats';
inputHeader.append(inputTitle, inputStats);

const inputArea = document.createElement('textarea');
inputArea.className = 'code-area';
inputArea.spellcheck = false;
inputArea.value = source;

inputPane.append(inputHeader, inputArea);

const outputPane = document.createElement('section');
outputPane.className = 'pane';

const outputHeader = document.createElement('div');
outputHeader.className = 'pane-header';
const outputTitle = document.createElement('span');
outputTitle.className = 'pane-title';

const viewToggle = document.createElement('div');
viewToggle.className = 'segmented compact';
const codeViewBtn = document.createElement('button');
codeViewBtn.type = 'button';
codeViewBtn.className = 'seg-btn';
codeViewBtn.textContent = labels.codeView;
const previewViewBtn = document.createElement('button');
previewViewBtn.type = 'button';
previewViewBtn.className = 'seg-btn';
previewViewBtn.textContent = labels.previewView;
viewToggle.append(codeViewBtn, previewViewBtn);

const outputStats = document.createElement('span');
outputStats.className = 'pane-stats';

outputHeader.append(outputTitle, viewToggle, outputStats);

const outputArea = document.createElement('textarea');
outputArea.className = 'code-area output-area';
outputArea.readOnly = true;
outputArea.spellcheck = false;
outputArea.placeholder = labels.outputPlaceholder;

const previewArea = document.createElement('div');
previewArea.className = 'preview-area';

outputPane.append(outputHeader, outputArea, previewArea);

panes.append(inputPane, outputPane);
shell.append(toolbar, panes);
app.append(shell);

function syncUI(): void {
	const targets = availableTargets(sourceFormat);
	if (!targets.includes(targetFormat)) {
		targetFormat = targets[0];
	}
	sourceDropdown.setOptions(allFormats, sourceFormat);
	targetDropdown.setOptions(targets, targetFormat);

	const supportsPreview = targetFormat === 'html' || targetFormat === 'md';
	if (!supportsPreview && viewMode === 'preview') {
		viewMode = 'code';
	}
	viewToggle.hidden = !supportsPreview;
	asciiOption.hidden = !(sourceFormat === 'text' && targetFormat === 'unicode');
	swapBtn.disabled = !canConvert(targetFormat, sourceFormat);

	inputTitle.textContent = formatLabel(sourceFormat);
	outputTitle.textContent = formatLabel(targetFormat);
	inputArea.placeholder = formatPlaceholder(sourceFormat);

	output = convertTemplate(source, sourceFormat, targetFormat, { preserveAscii });
	outputArea.value = output;
	inputStats.textContent = statsText(source);
	outputStats.textContent = statsText(output);

	const showPreview = supportsPreview && viewMode === 'preview';
	codeViewBtn.classList.toggle('active', !showPreview);
	previewViewBtn.classList.toggle('active', showPreview);
	outputArea.hidden = showPreview;
	previewArea.hidden = !showPreview;

	if (showPreview) {
		const htmlSource = targetFormat === 'html' ? output : markdownToHtml(output);
		if (htmlSource.trim()) {
			previewArea.innerHTML = DOMPurify.sanitize(htmlSource, {
				USE_PROFILES: { html: true },
				FORBID_TAGS: ['style', 'script', 'iframe']
			});
		} else {
			previewArea.textContent = '';
			const empty = document.createElement('p');
			empty.className = 'preview-empty';
			empty.textContent = labels.previewEmpty;
			previewArea.append(empty);
		}
	}

	copyBtn.disabled = !output;
	saveNoteBtn.disabled = !source.trim() && !output.trim();
	saveNoteBtn.hidden = !hasFolder;
	persist();
}

swapBtn.addEventListener('click', () => {
	if (!canConvert(targetFormat, sourceFormat)) {
		return;
	}
	const prevSource = sourceFormat;
	const prevTarget = targetFormat;
	const nextSource = output;
	sourceFormat = prevTarget;
	targetFormat = prevSource;
	source = nextSource;
	inputArea.value = source;
	syncUI();
	inputArea.focus();
});

asciiCheckbox.addEventListener('change', () => {
	preserveAscii = asciiCheckbox.checked;
	syncUI();
});

codeViewBtn.addEventListener('click', () => {
	viewMode = 'code';
	syncUI();
});

previewViewBtn.addEventListener('click', () => {
	viewMode = 'preview';
	syncUI();
});

copyBtn.addEventListener('click', () => {
	if (!output) {
		return;
	}
	vscode.postMessage({ type: 'copy', text: output });
	clearTimeout(copyFeedbackTimer);
	copyLabel.textContent = labels.copied;
	copyFeedbackTimer = setTimeout(() => {
		copyLabel.textContent = labels.copy;
	}, 1400);
});

saveNoteBtn.addEventListener('click', () => {
	if (targetFormat === 'text') {
		vscode.postMessage({ type: 'saveNote', content: output || source, format: 'text' });
		return;
	}
	let markdown: string;
	if (targetFormat === 'md') {
		markdown = output;
	} else if (sourceFormat === 'md') {
		markdown = source;
	} else if (targetFormat === 'json') {
		markdown = '```json\n' + output + '\n```';
	} else if (targetFormat === 'html') {
		markdown = '```html\n' + output + '\n```';
	} else {
		markdown = output || source;
	}
	vscode.postMessage({ type: 'saveNote', markdown, content: markdown, format: 'markdown' });
});

clearBtn.addEventListener('click', () => {
	source = '';
	inputArea.value = '';
	syncUI();
	inputArea.focus();
});

inputArea.addEventListener('input', () => {
	source = inputArea.value;
	syncUI();
});

inputArea.addEventListener('keydown', event => {
	if (event.key === 'Tab') {
		event.preventDefault();
		const start = inputArea.selectionStart;
		const end = inputArea.selectionEnd;
		inputArea.value = inputArea.value.slice(0, start) + '  ' + inputArea.value.slice(end);
		inputArea.selectionStart = inputArea.selectionEnd = start + 2;
		source = inputArea.value;
		syncUI();
	}
});

window.addEventListener('message', (event: MessageEvent<ConverterResponse>) => {
	if (event.origin === window.origin && event.data?.type === 'init') {
		hasFolder = event.data.hasFolder;
		syncUI();
	}
});

syncUI();
vscode.postMessage({ type: 'ready' });
