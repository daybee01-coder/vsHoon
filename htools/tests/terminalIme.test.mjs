/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { composeJamo, createTerminalImeAddon } from '../public/terminalIme.js';

function setup(t, desktop = false) {
	const ime = createTerminalImeAddon(() => sent.push('\n'));
	t.after(() => ime.dispose());
	const sent = [];
	const listeners = new Map();
	const element = {
		addEventListener(type, handler, options) {
			listeners.set(type + Boolean(options.capture), handler);
		}
	};
	const textarea = {
		style: {}, parentElement: { append() {} },
		ownerDocument: { createElement: () => ({ style: {}, remove() {} }), defaultView: { CompositionEvent: Event } },
		selectionStart: 2,
		value: '이전',
		dispatchEvent(event) {
			Object.defineProperty(event, 'target', { value: textarea });
			listeners.get(event.type + 'true')?.(event);
			if (event.cancelBubble) {
				return;
			}
			// Model xterm's target listeners between capture and bubble.
			if (event.type === 'blur') {
				textarea.value = '';
			}
			if (event.type === 'compositionend') {
				const start = textarea.selectionStart;
				setTimeout(() => {
					const text = textarea.value.slice(start);
					if (text) {
						sent.push(text);
					}
				}, 0);
			}
			listeners.get(event.type + 'false')?.(event);
		}
	};
	const fire = (type, props = {}) => textarea.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), props));
	const terminal = { element, textarea, options: {}, input: text => sent.push(text), blur: () => fire('blur'), focus: () => fire('focus') };
	ime.activate(terminal);
	fire('compositionstart', desktop ? { data: '' } : {});
	if (desktop) fire('compositionupdate', { data: '한' });
	textarea.value += '한';
	return { ime, terminal, fire, sent };
}

for (const ended of [false, true]) {
	test(`capture blur commits once with prior compositionend = ${ended}`, async t => {
		const { ime, terminal, fire, sent } = setup(t);
		if (ended) {
			fire('compositionend');
		}
		terminal.blur();
		assert.equal(ime.composing, false);
		await delay(5);
		terminal.focus();
		terminal.textarea.value = '새로운';
		fire('compositionend');
		await delay(5);
		assert.deepEqual(sent, ['한']);
	});
}

test('Shift+Enter sends the syllable once before the newline', async t => {
	const { ime, terminal, sent } = setup(t);
	// No native commit arrives here, so the addon falls back to blur.
	ime.runAfterComposition(terminal, () => sent.push('\n'));
	assert.deepEqual(sent, []);
	await delay(150);
	assert.deepEqual(sent, ['한', '\n']);
});

test('blur after normal delivery does not resend text', async t => {
	const { terminal, fire, sent } = setup(t);
	fire('compositionend');
	await delay(5);
	terminal.blur();
	assert.deepEqual(sent, ['한']);
});

test('a stale selection cannot resend the previous syllable without blur', async t => {
	const { terminal, fire, sent } = setup(t);
	const { textarea } = terminal;
	fire('compositionend');
	await delay(5);
	for (const syllable of '지금처럼처럼') {
		textarea.selectionStart = Math.max(0, textarea.value.length - 1);
		fire('compositionstart');
		textarea.value += syllable;
		fire('compositionend');
		await delay(5);
	}
	assert.equal(sent.join(''), '한지금처럼처럼');
});

test('cleanup preserves an overlapping composition', async t => {
	const { terminal, fire } = setup(t);
	fire('compositionend');
	terminal.textarea.selectionStart = 3;
	fire('compositionstart');
	terminal.textarea.value += '글';
	await delay(5);
	assert.equal(terminal.textarea.value, '이전한글');
});

test('screen reader mode retains the textarea context', async t => {
	const { terminal, fire } = setup(t);
	terminal.options.screenReaderMode = true;
	fire('compositionend');
	await delay(5);
	assert.equal(terminal.textarea.value, '이전한');
});

test('desktop commits continuous syllables once across overlapping browser events', async t => {
	const { terminal, fire, sent } = setup(t, true);
	fire('compositionend', { data: '한' });
	terminal.blur();
	terminal.focus();
	for (const data of '지금처럼처럼') {
		fire('compositionstart', { data: '' });
		fire('compositionupdate', { data });
		terminal.textarea.value += data;
		fire('compositionend', { data });
		fire('input', { inputType: 'insertText', data });
	}
	await delay(5);
	assert.equal(sent.join(''), '한지금처럼처럼');
});

test('Shift+Enter with IME key 229 waits for the commit and ignores the reposted Enter', async t => {
	const { fire, sent } = setup(t, true);
	fire('keydown', { code: 'Enter', keyCode: 229, shiftKey: true, isComposing: true });
	fire('compositionend', { data: '한' });
	fire('keydown', { code: 'Enter', keyCode: 13, shiftKey: true });
	fire('keyup', { code: 'Enter', keyCode: 13, shiftKey: true });
	await delay(5);
	assert.deepEqual(sent, ['한', '\n']);
	fire('keydown', { code: 'Enter', keyCode: 13, shiftKey: true });
	assert.deepEqual(sent, ['한', '\n', '\n']);
});

test('Ctrl+Enter no longer invokes the newline shortcut', async t => {
	const { fire, sent } = setup(t, true);
	fire('keydown', { code: 'Enter', keyCode: 13, ctrlKey: true });
	assert.deepEqual(sent, []);
});

test('jamo keys compose like a 2-beolsik IME', () => {
	assert.deepEqual(['ㅈㅣㄱㅡㅁ', 'ㅇㅣㄹㅓㅎ', 'ㅇㅏㄴㅈㅏ', 'ㄱㅏㅂㅅ', 'ㅇㅗㅐ', 'ㄲㅏㄸㅏ', 'ㄴㅇㄹ', 'ㅏㅏ'].map(composeJamo),
		['지금', '이렇', '안자', '값', '왜', '까따', 'ㄴㅇㄹ', 'ㅏㅏ']);
});
