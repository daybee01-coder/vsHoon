/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

// Time allowed for the IME to commit a syllable by itself after Shift+Enter.
export const nativeCommitTimeout = 100;

/**
 * Windows IMEs report Enter during a composition as key 229, then deliver the
 * same physical press again as a real Enter after the commit. Drop the second one.
 */
export function createEnterRepostFilter() {
	let armed = false;
	return {
		arm() {
			armed = true;
		},
		reset() {
			armed = false;
		},
		consume(event) {
			if (!armed || event.keyCode === 229 || !isEnter(event)) return false;
			armed = false;
			event.preventDefault();
			event.stopImmediatePropagation();
			return true;
		}
	};
}

const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
const vowels = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
const finals = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
const compoundJamo = new Map(['ㅗㅏㅘ', 'ㅗㅐㅙ', 'ㅗㅣㅚ', 'ㅜㅓㅝ', 'ㅜㅔㅞ', 'ㅜㅣㅟ', 'ㅡㅣㅢ', 'ㄱㅅㄳ', 'ㄴㅈㄵ', 'ㄴㅎㄶ',
	'ㄹㄱㄺ', 'ㄹㅁㄻ', 'ㄹㅂㄼ', 'ㄹㅅㄽ', 'ㄹㅌㄾ', 'ㄹㅍㄿ', 'ㄹㅎㅀ', 'ㅂㅅㅄ'].map(entry => [entry.slice(0, 2), entry[2]]));
// The standard Korean (2-beolsik) layout, for KeyA to KeyZ.
const plainJamo = 'ㅁㅠㅊㅇㄷㄹㅎㅗㅑㅓㅏㅣㅡㅜㅐㅔㅂㄱㄴㅅㅕㅍㅈㅌㅛㅋ';
const shiftedJamo = 'ㅁㅠㅊㅇㄸㄹㅎㅗㅑㅓㅏㅣㅡㅜㅒㅖㅃㄲㄴㅆㅕㅍㅉㅌㅛㅋ';

function getJamo(event) {
	const index = /^Key[A-Z]$/.test(event.code) ? event.code.charCodeAt(3) - 65 : -1;
	return (event.shiftKey ? shiftedJamo : plainJamo)[index];
}

/**
 * Builds the text that a 2-beolsik IME shows for a sequence of jamo keys.
 */
export function composeJamo(keys) {
	let text = '';
	let initial = '';
	let vowel = '';
	let final = '';
	const flush = () => {
		text += initial && vowel
			? String.fromCharCode(0xAC00 + (initials.indexOf(initial) * 21 + vowels.indexOf(vowel)) * 28 + (final ? finals.indexOf(final) : 0))
			: initial + vowel;
		initial = vowel = final = '';
	};
	for (const key of keys) {
		if (vowels.includes(key)) {
			if (final) {
				// A vowel takes the last final consonant as its own initial.
				const pair = [...compoundJamo].find(([, compound]) => compound === final)?.[0];
				const next = pair ? pair[1] : final;
				final = pair ? pair[0] : '';
				flush();
				initial = next;
				vowel = key;
			} else if (vowel) {
				const compound = compoundJamo.get(vowel + key);
				if (!compound) flush();
				vowel = compound ?? key;
			} else {
				vowel = key;
			}
		} else if (final && compoundJamo.has(final + key)) {
			final = compoundJamo.get(final + key);
		} else if (initial && vowel && !final && finals.includes(key)) {
			final = key;
		} else {
			flush();
			initial = key;
		}
	}
	flush();
	return text;
}

export function createTerminalImeAddon(onShiftEnter) {
	const listeners = new AbortController();
	let composing = false;
	let preview;
	let direct = false;
	let pendingText = '';
	let compositionEndTimer;
	let cleanupTimer;
	let compositionStart = 0;
	let lateCommit;
	let afterComposition = [];
	let commitTimer;
	let frame;
	// After a focus change, for example a screen capture, Chrome on Windows can stop
	// sending composition events. Only finished syllables arrive, as key characters.
	let compositionLost = false;
	let needsRefocus = false;
	let refocusing = false;
	let refocusTimer;
	let jamoKeys = [];
	const enterRepost = createEnterRepostFilter();
	function flushAfterComposition() {
		const actions = afterComposition;
		afterComposition = [];
		for (const action of actions) {
			action();
		}
	}
	return {
		get composing() {
			return composing;
		},
		runAfterComposition(terminal, action) {
			if (!composing && compositionEndTimer === undefined) {
				action();
				return;
			}
			afterComposition.push(action);
			if (!composing) return;
			// The IME commits the syllable itself. Forcing a blur first makes that
			// commit arrive again after the newline. Blur only if no commit comes.
			clearTimeout(commitTimer);
			commitTimer = setTimeout(() => {
				if (!composing) return;
				terminal.blur();
				terminal.focus();
			}, nativeCommitTimeout);
		},
		activate(terminal) {
			const { element, textarea } = terminal;
			const capture = { capture: true, signal: listeners.signal };
			let awaitingInput = false;
			let positioned = false;
			let heldFrames = 0;
			// Follow the cursor on every frame: the echo of the previous syllable moves
			// it after the composition starts. Read the buffer, because xterm updates the
			// textarea only on cursor moves, not on zoom or scroll.
			const position = () => {
				if ((direct || jamoKeys.length) && globalThis.requestAnimationFrame) frame = requestAnimationFrame(position);
				// Codex draws in synchronized frames and parks the cursor elsewhere inside
				// them. Hold the last position briefly, but never leave the preview unplaced.
				if (positioned && terminal.modes?.synchronizedOutputMode && heldFrames++ < 6) return;
				heldFrames = 0;
				positioned = true;
				const cell = terminal.dimensions?.css.cell;
				if (cell?.width && cell.height) {
					const { cursorX, cursorY, baseY, viewportY } = terminal.buffer.active;
					textarea.style.left = Math.min(cursorX, terminal.cols - 1) * cell.width + 'px';
					textarea.style.top = Math.min(baseY + cursorY - viewportY, terminal.rows - 1) * cell.height + 'px';
					textarea.style.lineHeight = cell.height + 'px';
				}
				preview.style.left = textarea.style.left;
				preview.style.top = textarea.style.top;
				preview.style.lineHeight = textarea.style.lineHeight;
			};
			const isDesktop = () => !terminal.options.screenReaderMode
				&& !/Android|iPhone|iPad/.test(textarea.ownerDocument.defaultView.navigator?.userAgent ?? '');
			const show = text => {
				if (!preview) {
					preview = textarea.ownerDocument.createElement('span');
					preview.style.cssText = 'position:absolute;z-index:2;white-space:pre;pointer-events:none;text-decoration:underline';
					textarea.parentElement.append(preview);
				}
				preview.hidden = false;
				preview.style.fontFamily = terminal.options.fontFamily;
				preview.style.fontSize = terminal.options.fontSize + 'px';
				preview.style.color = terminal.options.theme?.foreground ?? 'CanvasText';
				preview.style.background = terminal.options.theme?.background ?? 'Canvas';
				preview.textContent = text;
				globalThis.cancelAnimationFrame?.(frame);
				position();
			};
			const start = text => {
				compositionLost = false;
				needsRefocus = false;
				jamoKeys = [];
				direct = true;
				composing = true;
				awaitingInput = false;
				pendingText = text;
				show(text);
			};
			// Display only. The text to send always comes from the browser.
			const setJamoKeys = keys => {
				jamoKeys = keys;
				if (direct) return;
				if (compositionLost && keys.length) {
					show(composeJamo(keys));
				} else if (preview) {
					globalThis.cancelAnimationFrame?.(frame);
					preview.hidden = true;
					preview.textContent = '';
				}
			};
			const commitJamoKeys = text => {
				// The key that ends a syllable arrives before the syllable. Keep the rest.
				for (let length = jamoKeys.length; length > 0; length--) {
					if (composeJamo(jamoKeys.slice(0, length)) === text) {
						setJamoKeys(jamoKeys.slice(length));
						return;
					}
				}
				setJamoKeys([]);
			};
			// Make the browser connect the textarea to the IME again. Hide this from
			// xterm, which would report a focus change to the program.
			const scheduleRefocus = () => {
				clearTimeout(refocusTimer);
				refocusTimer = setTimeout(() => {
					if (composing || jamoKeys.length || textarea.ownerDocument.activeElement !== textarea) return;
					needsRefocus = false;
					refocusing = true;
					textarea.blur();
					textarea.focus({ preventScroll: true });
					refocusing = false;
				}, 0);
			};
			// Own desktop IME events from start to finish. Do not let xterm schedule
			// a second send from textarea offsets that can span multiple syllables.
			const finish = text => {
				composing = false;
				direct = false;
				globalThis.cancelAnimationFrame?.(frame);
				pendingText = '';
				preview.hidden = true;
				preview.textContent = '';
				// After a focus change, for example a screen capture, an IME can deliver the
				// same syllable again as plain text, even after the next keydown.
				lateCommit = text ? { text, time: Date.now() } : undefined;
				clearTimeout(commitTimer);
				if (text) terminal.input(text, true);
				flushAfterComposition();
				clearTimeout(cleanupTimer);
				cleanupTimer = setTimeout(() => {
					cleanupTimer = undefined;
					if (!composing && !terminal.options.screenReaderMode) textarea.value = '';
				}, 0);
			};
			element.addEventListener('compositionupdate', event => {
				if (event.target !== textarea) return;
				if (!composing && event.data && isDesktop()) {
					// After a focus change an IME can continue without compositionstart.
					// Ignore the syllable that the blur already sent.
					if (event.data === lateCommit?.text && Date.now() - lateCommit.time < 1000) return;
					start(event.data);
				}
				if (!direct) return;
				event.stopPropagation();
				pendingText = event.data;
				preview.textContent = pendingText;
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
				direct = isDesktop() && typeof event.data === 'string';
				if (direct) {
					event.stopPropagation();
					start(event.data);
				}
				compositionStart = textarea.selectionStart;
				composing = true;
				awaitingInput = false;
			}, capture);
			element.addEventListener('compositionend', event => {
				if (event.target !== textarea) return;
				composing = false;
				awaitingInput = false;
				clearTimeout(commitTimer);
				// Schedule this on bubble, after xterm schedules its textarea read.
				clearTimeout(compositionEndTimer);
				compositionEndTimer = setTimeout(() => {
					compositionEndTimer = undefined;
					// xterm has read the committed text. A stale selection can otherwise
					// include the previous syllable in the next composition.
					if (!composing && !terminal.options.screenReaderMode && textarea.value) {
						textarea.value = '';
					}
					flushAfterComposition();
				}, 0);
			}, { signal: listeners.signal });
			element.addEventListener('keydown', event => {
				if (event.target !== textarea) return;
				clearTimeout(refocusTimer);
				if (enterRepost.consume(event)) return;
				// An ordinary key means the IME has settled. Equal text after it is new.
				if (event.keyCode !== 229) lateCommit = undefined;
				clearTimeout(cleanupTimer);
				cleanupTimer = undefined;
				if (onShiftEnter && isShiftEnter(event) && !composing && compositionEndTimer === undefined
					&& isDesktop() && (event.keyCode === 229 || jamoKeys.length)) {
					// Without composition events the syllable arrives after this key. Send the
					// newline after it. Do not cancel key 229: Chrome would drop the syllable.
					event.stopPropagation();
					if (event.keyCode === 229) enterRepost.arm();
					else event.preventDefault();
					awaitingInput = true;
					afterComposition.push(onShiftEnter);
					clearTimeout(commitTimer);
					commitTimer = setTimeout(() => {
						setJamoKeys([]);
						flushAfterComposition();
					}, nativeCommitTimeout);
					return;
				}
				if (onShiftEnter && isShiftEnter(event)) {
					event.preventDefault();
					event.stopPropagation();
					awaitingInput = false;
					if (composing) enterRepost.arm();
					this.runAfterComposition(terminal, onShiftEnter);
					return;
				}
				if (direct && event.keyCode === 229) {
					// xterm does not know about this composition. Its deferred textarea
					// diff would send the unfinished syllable (Enter reaches it too).
					event.stopPropagation();
					return;
				}
				if (!composing && isDesktop()) {
					const isModifier = /^(Shift|Control|Alt|Meta|CapsLock)/.test(event.code);
					if (event.keyCode !== 229 && !isModifier) {
						setJamoKeys([]);
						// The IME holds no syllable now, so a focus change cannot cut one.
						if (needsRefocus) scheduleRefocus();
					} else if (event.keyCode === 229 && !event.ctrlKey && !event.altKey && !event.metaKey) {
						const jamo = getJamo(event);
						if (jamo) setJamoKeys([...jamoKeys, jamo]);
						else if (event.code === 'Backspace') setJamoKeys(jamoKeys.slice(0, -1));
					}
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
			element.addEventListener('keyup', event => {
				if (isEnter(event)) enterRepost.reset();
			}, capture);
			element.addEventListener('keypress', event => {
				// The same text follows as an input event. If xterm also handles the
				// keypress, every syllable is sent twice.
				if (event.target !== textarea || event.charCode < 0x80 || terminal.options.screenReaderMode) return;
				event.stopPropagation();
				awaitingInput = !composing;
				const repeated = lateCommit?.text === String.fromCharCode(event.charCode) && Date.now() - lateCommit.time < 1000;
				if (!composing && !compositionLost && compositionEndTimer === undefined && !repeated && isDesktop()) {
					compositionLost = true;
					needsRefocus = true;
				}
			}, capture);
			element.addEventListener('input', event => {
				if (event.target !== textarea) return;
				if (event.inputType === 'insertText' && jamoKeys.length) commitJamoKeys(event.data);
				const repeated = lateCommit && event.inputType === 'insertText' && event.data === lateCommit.text
					&& Date.now() - lateCommit.time < 1000;
				if (repeated) lateCommit = undefined;
				if (direct || repeated) {
					event.stopPropagation();
					if (!direct) {
						textarea.value = '';
						flushAfterComposition();
					}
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
					if (afterComposition.length) {
						clearTimeout(commitTimer);
						flushAfterComposition();
					}
				}
			}, capture);
			element.addEventListener('focus', event => {
				if (event.target === textarea && refocusing) event.stopPropagation();
			}, capture);
			element.addEventListener('blur', event => {
				if (event.target !== textarea) {
					return;
				}
				if (refocusing) {
					event.stopPropagation();
					return;
				}
				clearTimeout(refocusTimer);
				setJamoKeys([]);
				if (compositionLost) needsRefocus = true;
				awaitingInput = false;
				enterRepost.reset();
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
			globalThis.cancelAnimationFrame?.(frame);
			preview?.remove();
			clearTimeout(refocusTimer);
			clearTimeout(cleanupTimer);
			clearTimeout(commitTimer);
			clearTimeout(compositionEndTimer);
			afterComposition = [];
		}
	};
}

export function isEnter(event) {
	return event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter' || event.keyCode === 13;
}

export function isShiftEnter(event) {
	return event.shiftKey && !event.ctrlKey && !event.altKey && !event.metaKey && isEnter(event);
}
