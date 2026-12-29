/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export function createTerminalImeAddon(onShiftEnter) {
	const listeners = new AbortController();
	let composing = false;
	let preview;
	let direct = false;
	let pendingText = '';
	let compositionEndTimer;
	let cleanupTimer;
	let committed;
	let compositionStart = 0;
	let afterComposition = [];
	return {
		get composing() {
			return composing;
		},
		runAfterComposition(terminal, action) {
			if (!composing && compositionEndTimer === undefined) {
				action();
				return;
			}
			if (!composing) {
				afterComposition.push(action);
				return;
			}
			// Blur commits the active syllable before the newline.
			terminal.blur();
			terminal.focus();
			action();
		},
		activate(terminal) {
			const { element, textarea } = terminal;
			const capture = { capture: true, signal: listeners.signal };
			let awaitingInput = false;
			// Own desktop IME events from start to finish. Do not let xterm schedule
			// a second send from textarea offsets that can span multiple syllables.
			const finish = text => {
				composing = false;
				direct = false;
				pendingText = '';
				preview.hidden = true;
				preview.textContent = '';
				committed = text;
				if (text) terminal.input(text, true);
				clearTimeout(cleanupTimer);
				cleanupTimer = setTimeout(() => {
					cleanupTimer = undefined;
					committed = undefined;
					if (!composing && !terminal.options.screenReaderMode) textarea.value = '';
				}, 0);
			};
			element.addEventListener('compositionupdate', event => {
				if (event.target !== textarea || !direct) return;
				event.stopPropagation();
				pendingText = event.data;
				preview.textContent = pendingText;
				preview.style.left = textarea.style.left;
				preview.style.top = textarea.style.top;
				preview.style.lineHeight = textarea.style.lineHeight;
			}, capture);
			// A native end may arrive after the capture overlay has closed.
			// xterm would otherwise read the new textarea using the old offsets.
			element.addEventListener('compositionend', event => {
				if (event.target !== textarea) return;
				if (direct) {
					event.stopPropagation();
					finish(event.data ?? pendingText);
				} else if (!composing) {
					event.stopPropagation();
				}
			}, capture);
			element.addEventListener('compositionstart', event => {
				if (event.target !== textarea) return;
				direct = !terminal.options.screenReaderMode && !/Android|iPhone|iPad/.test(textarea.ownerDocument.defaultView.navigator?.userAgent ?? '') && typeof event.data === 'string';
				if (direct) {
					event.stopPropagation();
					if (!preview) {
						preview = textarea.ownerDocument.createElement('span');
						preview.style.cssText = 'position:absolute;z-index:2;white-space:pre;pointer-events:none;background:CanvasText;color:Canvas';
						textarea.parentElement.append(preview);
					}
					preview.hidden = false;
					preview.style.fontFamily = terminal.options.fontFamily;
					preview.style.fontSize = terminal.options.fontSize + 'px';
					pendingText = event.data;
				}
				compositionStart = textarea.selectionStart;
				composing = true;
				awaitingInput = false;
			}, capture);
			element.addEventListener('compositionend', event => {
				if (event.target !== textarea) return;
				composing = false;
				awaitingInput = false;
				// Schedule this on bubble, after xterm schedules its textarea read.
				clearTimeout(compositionEndTimer);
				compositionEndTimer = setTimeout(() => {
					compositionEndTimer = undefined;
					// xterm has read the committed text. A stale selection can otherwise
					// include the previous syllable in the next composition.
					if (!composing && !terminal.options.screenReaderMode && textarea.value) {
						textarea.value = '';
					}
					const actions = afterComposition;
					afterComposition = [];
					for (const action of actions) {
						action();
					}
				}, 0);
			}, { signal: listeners.signal });
			element.addEventListener('keydown', event => {
				if (event.target !== textarea) return;
				clearTimeout(cleanupTimer);
				cleanupTimer = undefined;
				committed = undefined;
				if (onShiftEnter && isShiftEnter(event)) {
					event.preventDefault();
					event.stopPropagation();
					awaitingInput = false;
					this.runAfterComposition(terminal, onShiftEnter);
					return;
				}
				awaitingInput = event.keyCode === 229 && !event.isComposing && !composing
					&& compositionEndTimer === undefined && !event.ctrlKey && !event.altKey && !event.metaKey
					&& !terminal.options.screenReaderMode;
				if (awaitingInput) {
					// Let the browser edit the textarea. xterm's deferred keydown diff can
					// resend text that its input listener already delivered (xterm.js #6045).
					event.stopPropagation();
				}
			}, capture);
			element.addEventListener('input', event => {
				if (event.target !== textarea) return;
				if (direct || (cleanupTimer !== undefined && event.inputType === 'insertText' && event.data === committed)) {
					event.stopPropagation();
					return;
				}
				if (!terminal.options.screenReaderMode && event.inputType === 'insertText'
					&& (event.isComposing || composing || compositionEndTimer !== undefined)) {
					// xterm will read this change from the textarea when it sends the composition.
					event.stopPropagation();
					return;
				}
				if (!awaitingInput) return;
				awaitingInput = false;
				if (event.isComposing) return;
				const data = event.inputType === 'deleteContentBackward' ? '\x7f'
					: event.inputType === 'insertText' ? event.data : null;
				if (data) {
					event.stopPropagation();
					terminal.input(data, true);
				}
			}, capture);
			element.addEventListener('blur', event => {
				if (event.target !== textarea) {
					return;
				}
				awaitingInput = false;
				if (direct) {
					finish(pendingText);
					return;
				}
				if (terminal.options.screenReaderMode || (!composing && compositionEndTimer === undefined)) {
					return;
				}
				// Blur clears xterm's textarea. Capture only the active syllable first.
				const pending = textarea.value.slice(compositionStart);
				if (composing) {
					// Some IMEs omit compositionend on blur. Close xterm's preview too.
					textarea.dispatchEvent(new textarea.ownerDocument.defaultView.CompositionEvent('compositionend', { bubbles: true, data: pending }));
				}
				// xterm's deferred read will see the empty textarea after blur.
				if (pending) {
					terminal.input(pending, true);
				}
			}, capture);
		},
		dispose() {
			listeners.abort();
			preview?.remove();
			clearTimeout(cleanupTimer);
			clearTimeout(compositionEndTimer);
			afterComposition = [];
		}
	};
}

function isShiftEnter(event) {
	return event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey
		&& (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter' || event.keyCode === 13);
}

export function createGhosttyImeAddon(onShiftEnter) {
	const listeners = new AbortController();
	let preview;
	let frame;
	let composing = false;
	let pending = '';
	let renderer;
	let cursorStyle;
	let cleanupTimer;
	function hide() {
		if (composing) renderer.setCursorStyle(cursorStyle);
		composing = false;
		cancelAnimationFrame(frame);
		preview.hidden = true;
		pending = '';
	}
	return {
		get composing() {
			return composing;
		},
		activate(terminal) {
			const { element, textarea } = terminal;
			renderer = terminal.renderer;
			const options = { signal: listeners.signal };
			let awaitingText = false;
			element.style.position = 'relative';
			// Keep browser preedit text out of the editable host below the canvas.
			element.contentEditable = 'false';
			element.addEventListener('focus', () => textarea.focus({ preventScroll: true }), options);
			if (document.activeElement === element) textarea.focus({ preventScroll: true });
			preview = document.createElement('canvas');
			preview.hidden = true;
			preview.setAttribute('aria-hidden', 'true');
			preview.style.cssText = 'position:absolute;pointer-events:none;z-index:1';
			element.append(preview);

			function draw(text) {
				pending = text;
				preview.hidden = !text;
				if (!text) return;
				const { fontFamily, fontSize, theme } = terminal.options;
				const { width, height, baseline } = terminal.renderer.getMetrics();
				const ratio = window.devicePixelRatio || 1;
				const context = preview.getContext('2d');
				const font = fontSize + 'px ' + fontFamily;
				context.font = font;
				const size = Math.max(width, Math.ceil(context.measureText(text).width / width) * width);
				// Korean glyphs can extend beyond the cell measured from Latin M.
				const padding = Math.ceil(fontSize / 2);
				const canvasWidth = size + padding * 2;
				const canvasHeight = height + padding * 2;
				preview.style.transform = 'translate(-' + padding + 'px, -' + padding + 'px)';
				preview.width = Math.ceil(canvasWidth * ratio);
				preview.height = Math.ceil(canvasHeight * ratio);
				preview.style.width = canvasWidth + 'px';
				preview.style.height = canvasHeight + 'px';
				context.scale(ratio, ratio);
				context.font = font;
				context.translate(padding, padding);
				context.fillStyle = theme.foreground;
				context.fillText(text, 0, baseline);
				context.fillRect(0, height - 1, size, 1);
			}

			function position() {
				const { width, height } = terminal.renderer.getMetrics();
				const { cursorX, cursorY } = terminal.buffer.active;
				const left = Math.min(cursorX, terminal.cols - 1) * width + 'px';
				const top = cursorY * height + 'px';
				preview.style.left = left;
				preview.style.top = top;
				// Anchor the native candidate window to the same cell.
				textarea.style.position = 'absolute';
				textarea.style.left = left;
				textarea.style.top = top;
				textarea.style.height = height + 'px';
				if (composing) frame = requestAnimationFrame(position);
			}
			// Wait for the browser to distinguish typed letters from an IME sequence.
			// Ghostty otherwise sends the physical key before compositionstart.
			textarea.addEventListener('beforeinput', event => {
				if (!awaitingText || composing || event.isComposing || event.inputType !== 'insertText' || !event.data) return;
				awaitingText = false;
				event.preventDefault();
				terminal.input(event.data, true);
			}, options);
			element.addEventListener('keydown', event => {
				awaitingText = false;
				if (event.target === textarea && !event.ctrlKey && !event.altKey && !event.metaKey
					&& !event.isComposing && !composing && event.key.length === 1) {
					awaitingText = true;
					event.stopPropagation();
					return;
				}
				if (isShiftEnter(event)) {
					event.preventDefault();
					event.stopImmediatePropagation();
					if (composing || event.isComposing) {
						textarea.blur();
						textarea.focus({ preventScroll: true });
					}
					onShiftEnter();
				} else if (!composing && event.keyCode === 229) {
					position();
				}
			}, { ...options, capture: true });
			element.addEventListener('compositionstart', event => {
				hide();
				clearTimeout(cleanupTimer);
				awaitingText = false;
				cursorStyle = terminal.options.cursorStyle;
				renderer.setCursorStyle('underline');
				composing = true;
				draw(event.data);
				position();
			}, options);
			element.addEventListener('compositionupdate', event => {
				if (composing) draw(event.data);
			}, options);
			// Capture tools can interrupt the native IME without ending Ghostty's
			// composition. Close it once and suppress a late native commit.
			element.addEventListener('compositionend', event => {
				if (!composing) event.stopPropagation();
				hide();
				clearTimeout(cleanupTimer);
				cleanupTimer = setTimeout(() => {
					if (!composing && textarea.selectionStart === textarea.selectionEnd) textarea.value = '';
				}, 0);
			}, { ...options, capture: true });
			function finishComposition() {
				if (composing) {
					textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: pending }));
				}
			}
			textarea.addEventListener('blur', finishComposition, options);
			let restoreFocus = false;
			window.addEventListener('blur', () => {
				restoreFocus = document.activeElement === textarea;
				awaitingText = false;
				finishComposition();
			}, options);
			window.addEventListener('focus', () => {
				if (restoreFocus && document.activeElement === document.body && element.getClientRects().length) {
					textarea.focus({ preventScroll: true });
				}
				restoreFocus = false;
			}, options);
		},
		dispose() {
			listeners.abort();
			clearTimeout(cleanupTimer);
			hide();
			preview.remove();
		}
	};
}
