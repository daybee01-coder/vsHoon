/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Opened with ?imeDebug=1. Shows the raw IME events on screen. Nothing is stored or sent.
export function showImeEvents(terminal, container) {
	const panel = document.createElement('pre');
	panel.style.cssText = 'position:fixed;right:8px;top:8px;z-index:99999;margin:0;padding:8px;max-width:46vw;font:11px monospace;background:#222;color:#fff;opacity:.9;pointer-events:none';
	document.body.append(panel);
	const lines = [];
	for (const type of ['keydown', 'keypress', 'compositionstart', 'compositionupdate', 'compositionend', 'input', 'focus', 'blur']) {
		container.addEventListener(type, event => {
			const { textarea, modes, buffer } = terminal;
			const detail = event.data ?? (event.keyCode ? event.keyCode + ' ' + event.code : '');
			lines.push([type, detail, event.inputType, event.isComposing ? 'composing' : '', 'sync=' + Number(modes.synchronizedOutputMode),
				'cursor=' + buffer.active.cursorX + ',' + buffer.active.cursorY, 'at=' + textarea.style.left + ',' + textarea.style.top].filter(Boolean).join(' '));
			panel.textContent = lines.slice(-24).join('\n');
		}, true);
	}
}
