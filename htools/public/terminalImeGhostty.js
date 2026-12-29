/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Kept for comparison only. Loaded when the page is opened with ?terminal=ghostty.
import { createEnterRepostFilter, isEnter, isShiftEnter, nativeCommitTimeout } from './terminalIme.js?v=47';

export function createGhosttyImeAddon(onShiftEnter) {
	const listeners = new AbortController();
	let preview;
	let frame;
	let composing = false;
	let pending = '';
	let renderer;
	let cursorStyle;
	let cleanupTimer;
	let recoveryTimer;
	let commitTimer;
	const enterRepost = createEnterRepostFilter();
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
			let interrupted = false;
			let committedText;
			let queuedNewlines = 0;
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
			// A direct insertText can arrive without a printable keydown (IME Process,
			// dictation). Leave composition commits to Ghostty's compositionend handler.
			textarea.addEventListener('beforeinput', event => {
				if (event.isComposing || event.inputType !== 'insertText' || !event.data) return;
				event.preventDefault();
				if (interrupted) {
					// Some IMEs provide the final text here instead of compositionend.
					finishInterrupted(event.data);
					return;
				}
				if (!composing && event.data !== committedText) terminal.input(event.data, true);
				committedText = undefined;
			}, options);
			element.addEventListener('keyup', event => {
				if (isEnter(event)) enterRepost.reset();
			}, { ...options, capture: true });
			element.addEventListener('keydown', event => {
				if (enterRepost.consume(event)) return;
				if (interrupted && !event.isComposing && !['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) {
					finishInterrupted();
				}
				committedText = undefined;
				// Let the browser distinguish typed letters from an IME sequence.
				if (event.target === textarea && !event.ctrlKey && !event.altKey && !event.metaKey
					&& !event.isComposing && !composing && event.key.length === 1) {
					event.stopPropagation();
					return;
				}
				if (isShiftEnter(event)) {
					event.preventDefault();
					event.stopImmediatePropagation();
					if (composing) {
						// The IME commits the syllable itself. Forcing a blur first makes that
						// commit arrive again after the newline. Blur only if no commit comes.
						queuedNewlines++;
						enterRepost.arm();
						clearTimeout(commitTimer);
						commitTimer = setTimeout(() => {
							if (!composing || document.activeElement !== textarea) return;
							textarea.blur();
							textarea.focus({ preventScroll: true });
							scheduleRecovery();
						}, nativeCommitTimeout);
					} else {
						onShiftEnter();
					}
				} else if (!composing && event.keyCode === 229) {
					position();
				}
			}, { ...options, capture: true });
			element.addEventListener('compositionstart', event => {
				if (interrupted) finishInterrupted();
				hide();
				clearTimeout(cleanupTimer);
				committedText = undefined;
				cursorStyle = terminal.options.cursorStyle;
				renderer.setCursorStyle('underline');
				composing = true;
				draw(event.data);
				position();
			}, { ...options, capture: true });
			element.addEventListener('compositionupdate', event => {
				if (composing) draw(event.data);
			}, options);
			// Blur may precede the final native syllable. Wait for it before using
			// the last preview, especially while a capture overlay owns focus.
			element.addEventListener('compositionend', event => {
				if (!composing) {
					event.stopPropagation();
					return;
				}
				clearTimeout(recoveryTimer);
				clearTimeout(commitTimer);
				interrupted = false;
				committedText = event.data;
				hide();
				clearTimeout(cleanupTimer);
				cleanupTimer = setTimeout(() => {
					committedText = undefined;
					if (!composing && textarea.selectionStart === textarea.selectionEnd) textarea.value = '';
				}, 0);
			}, { ...options, capture: true });
			// Ghostty has already delivered the committed text at this point.
			element.addEventListener('compositionend', () => {
				while (queuedNewlines > 0) {
					queuedNewlines--;
					onShiftEnter();
				}
			}, options);
			function finishInterrupted(text = pending) {
				if (interrupted && composing) {
					textarea.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: text }));
				}
			}
			function scheduleRecovery() {
				if (!composing) return;
				interrupted = true;
				clearTimeout(recoveryTimer);
				if (document.hasFocus()) recoveryTimer = setTimeout(finishInterrupted, 100);
			}
			textarea.addEventListener('blur', () => {
				enterRepost.reset();
				scheduleRecovery();
			}, options);
			let restoreFocus = false;
			window.addEventListener('blur', () => {
				restoreFocus = document.activeElement === textarea;
				scheduleRecovery();
			}, options);
			window.addEventListener('focus', () => {
				if (interrupted) scheduleRecovery();
				if (restoreFocus && document.activeElement === document.body && element.getClientRects().length) {
					textarea.focus({ preventScroll: true });
				}
				restoreFocus = false;
			}, options);
		},
		dispose() {
			listeners.abort();
			clearTimeout(recoveryTimer);
			clearTimeout(commitTimer);
			clearTimeout(cleanupTimer);
			hide();
			preview.remove();
		}
	};
}
