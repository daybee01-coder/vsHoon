/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

test('xterm.js Korean input in Chrome', async t => {
	const browser = await chromium.launch(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });
	t.after(() => browser.close());
	const page = await browser.newPage();
	const errors = [];
	page.on('pageerror', error => errors.push(error.message));
	const files = new Map([
		['/xterm.js', '../node_modules/@xterm/xterm/lib/xterm.js'],
		['/xterm.css', '../node_modules/@xterm/xterm/css/xterm.css'],
		['/terminalIme.js', '../public/terminalIme.js'],
		['/vsshWorkspace.js', '../public/vsshWorkspace.js']
	]);
	await page.route('http://localhost/**', route => {
		const path = new URL(route.request().url()).pathname;
		if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<link rel="stylesheet" href="/xterm.css"><div id="terminal"></div><script src="/xterm.js"></script>' });
		const file = files.get(path);
		return file ? route.fulfill({ path: fileURLToPath(new URL(file, import.meta.url)) }) : route.abort();
	});
	await page.goto('http://localhost/');
	await page.evaluate(async () => {
		const { createTerminalImeAddon } = await import('/terminalIme.js');
		const term = window.term = new window.Terminal();
		window.sent = [];
		term.onData(data => window.sent.push(data));
		term.open(document.getElementById('terminal'));
		term.loadAddon(createTerminalImeAddon(() => window.sent.push('\n')));
		term.focus();
	});
	const client = await page.context().newCDPSession(page);
	const compose = text => client.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length });
	const key = (type, virtualKey) => client.send('Input.dispatchKeyEvent', {
		type, modifiers: 8, code: 'Enter', key: virtualKey === 229 ? 'Process' : 'Enter', windowsVirtualKeyCode: virtualKey
	});
	const read = () => page.evaluate(() => window.sent.splice(0).join(''));

	await t.test('preview follows a late echo of the previous syllable', async () => {
		await compose('한');
		await page.keyboard.insertText('한');
		await compose('ㄱ');
		await page.evaluate(() => new Promise(resolve => window.term.write('한', resolve)));
		await page.waitForTimeout(100);
		const column = await page.evaluate(() => {
			const { term } = window;
			const preview = [...term.textarea.parentElement.children].find(child => child.textContent === 'ㄱ' && !child.hidden);
			const width = term.element.querySelector('.xterm-screen').getBoundingClientRect().width / term.cols;
			return Math.round(parseFloat(preview.style.left) / width);
		});
		await page.keyboard.insertText('글');
		assert.deepEqual([column, await read()], [2, '한글']);
	});

	await t.test('preview is shown at the cursor in synchronized frames, after zoom and scroll, and without compositionstart', async () => {
		const placement = () => page.evaluate(() => {
			const { term } = window;
			const screen = term.element.querySelector('.xterm-screen').getBoundingClientRect();
			const preview = [...term.textarea.parentElement.children].find(child => child.textContent === '안' && !child.hidden)?.getBoundingClientRect();
			const { cursorX, cursorY, baseY, viewportY } = term.buffer.active;
			return preview && [Math.round((preview.x - screen.x) / screen.width * term.cols) - cursorX,
				Math.round((preview.y - screen.y) / screen.height * term.rows) - (baseY + cursorY - viewportY)];
		});
		const placements = [];
		const run = async (setup, begin) => {
			await page.evaluate(setup);
			await page.waitForTimeout(50);
			await begin();
			await page.waitForTimeout(200);
			placements.push(await placement());
			await page.evaluate(() => window.term.blur());
			await page.evaluate(() => new Promise(resolve => {
				window.term.focus();
				window.term.write('\x1b[?2026l', resolve);
			}));
		};
		await run(() => new Promise(resolve => window.term.write('\x1b[?2026h\x1b[5;9H', resolve)), () => compose('안'));
		await run(() => { window.term.options.fontSize = 22; }, () => compose('안'));
		await run(() => new Promise(resolve => window.term.write('\r\n'.repeat(40) + '\x1b[8;5H', () => {
			window.term.scrollLines(-3);
			resolve();
		})), () => compose('안'));
		await page.waitForTimeout(1000);
		await run(() => window.term.scrollToBottom(), () => page.evaluate(() => {
			window.term.textarea.dispatchEvent(new CompositionEvent('compositionupdate', { bubbles: true, data: '안' }));
		}));
		assert.deepEqual([placements, await read()], [[[0, 0], [0, 0], [0, 0], [0, 0]], '안안안안']);
	});

	await t.test('IME key events during a composition do not send unfinished syllables', async () => {
		const imeKey = (type, code) => client.send('Input.dispatchKeyEvent', { type, code, key: 'Process', windowsVirtualKeyCode: 229 });
		for (const steps of [['ㅎ', '하', '한'], ['ㄱ', '그', '글']]) {
			for (const text of steps) {
				await imeKey('rawKeyDown', 'KeyR');
				await compose(text);
				await imeKey('keyUp', 'KeyR');
				await page.waitForTimeout(40);
			}
			await imeKey('rawKeyDown', 'Enter');
			await page.waitForTimeout(20);
			await page.keyboard.insertText(steps.at(-1));
			await page.waitForTimeout(20);
		}
		assert.equal(await read(), '한글');
	});

	await t.test('a commit that arrives after a focus change is not sent twice', async () => {
		await compose('한');
		await page.evaluate(() => {
			window.term.blur();
			window.term.focus();
		});
		await page.waitForTimeout(50);
		await page.keyboard.insertText('한');
		await compose('한');
		await page.keyboard.insertText('한');
		assert.equal(await read(), '한한');
	});

	await t.test('text delivered again as a key character or late input is sent once', async () => {
		const imeKeydown = () => client.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code: 'KeyR', key: 'Process', windowsVirtualKeyCode: 229 });
		const character = text => client.send('Input.dispatchKeyEvent', { type: 'char', text, unmodifiedText: text, key: text });
		const results = [];
		for (const composed of [false, true]) {
			for (const text of '안녕녕') {
				await imeKeydown();
				if (composed) {
					await compose(text);
					await page.keyboard.insertText(text);
				}
				await character(text);
			}
			results.push(await read());
		}
		for (const text of '안녕녕') {
			await imeKeydown();
			await compose(text);
			await page.keyboard.insertText(text);
			await page.waitForTimeout(20);
			await imeKeydown();
			await page.keyboard.insertText(text);
		}
		results.push(await read());
		assert.deepEqual(results, ['안녕녕', '안녕녕', '안녕녕']);
	});

	await t.test('without composition events the preview follows the keys, and an ordinary key reconnects the IME', async () => {
		await page.evaluate(() => {
			window.focusEvents = [];
			for (const type of ['blur', 'focus']) document.getElementById('terminal').addEventListener(type, () => window.focusEvents.push(type), true);
			return new Promise(resolve => window.term.write('\x1b[?1004h', resolve));
		});
		// A screen capture interrupts a syllable. Drop xterm's focus reports for it.
		await compose('렇');
		await page.evaluate(() => {
			window.term.blur();
			window.term.focus();
			window.focusEvents = [];
		});
		assert.equal((await read()).replace(/\x1b\[[IO]/g, ''), '렇');
		const imeKey = code => client.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key: 'Process', windowsVirtualKeyCode: 229 });
		const character = text => client.send('Input.dispatchKeyEvent', { type: 'char', text, unmodifiedText: text, key: text });
		const previews = [];
		const step = async action => {
			await action;
			previews.push(await page.evaluate(() => [...window.term.textarea.parentElement.children]
				.find(child => child.style.textDecoration.includes('underline'))?.textContent));
		};
		// The order in the reported log: the next syllable starts before the commit.
		for (const code of ['KeyW', 'KeyL', 'KeyR', 'KeyM']) await step(imeKey(code));
		await step(character('지'));
		await step(imeKey('KeyA'));
		await step(imeKey('Backspace'));
		await step(imeKey('KeyA'));
		await imeKey('Space');
		await step(character('금'));
		const before = await page.evaluate(() => window.focusEvents.length);
		await page.keyboard.press('Space');
		await page.waitForTimeout(30);
		const after = await page.evaluate(() => window.focusEvents);
		await step(compose('한'));
		await page.keyboard.insertText('한');
		await page.evaluate(() => new Promise(resolve => window.term.write('\x1b[?1004l', resolve)));
		assert.deepEqual([previews, before, after, await read()],
			[['', '', '', '', '그', '금', '그', '금', '', '한'], 0, ['blur', 'focus'], '지금 한']);
	});

	await t.test('without composition events Shift+Enter sends the newline after the syllable', async () => {
		const imeKey = code => client.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', code, key: 'Process', windowsVirtualKeyCode: 229 });
		const character = text => client.send('Input.dispatchKeyEvent', { type: 'char', text, unmodifiedText: text, key: text });
		const results = [];
		for (const late of [0, 30]) {
			for (const reposted of [false, true]) {
				await imeKey('KeyR');
				await imeKey('KeyM');
				await key('rawKeyDown', 229);
				await page.waitForTimeout(late);
				await character('그');
				if (reposted) await key('rawKeyDown', 13);
				await key('keyUp', 13);
				await page.waitForTimeout(150);
				results.push(await read());
			}
		}
		// The IME holds no syllable: the newline must still be sent.
		await key('rawKeyDown', 229);
		await key('rawKeyDown', 13);
		await key('keyUp', 13);
		await page.waitForTimeout(150);
		results.push(await read());
		await key('rawKeyDown', 13);
		await key('keyUp', 13);
		results.push(await read());
		assert.deepEqual(results, ['그\n', '그\n', '그\n', '그\n', '\n', '\n']);
	});

	await t.test('Shift+Enter waits for the native commit and sends one newline', async () => {
		for (const late of [0, 30]) {
			for (const reposted of [false, true]) {
				await compose('한');
				await key('rawKeyDown', 229);
				await page.waitForTimeout(late);
				await page.keyboard.insertText('한');
				if (reposted) await key('rawKeyDown', 13);
				await key('keyUp', 13);
				await page.waitForTimeout(150);
				await compose('글');
				await page.keyboard.insertText('글');
				assert.equal(await read(), '한\n글', `late=${late} reposted=${reposted}`);
			}
		}
	});

	await t.test('a drag selects text after a program requests mouse reporting', async () => {
		const drag = async () => {
			const box = await page.locator('.xterm-screen').boundingBox();
			await page.mouse.move(box.x + 1, box.y + 5);
			await page.mouse.down();
			await page.mouse.move(box.x + box.width / 2, box.y + 5, { steps: 5 });
			await page.mouse.up();
			return page.evaluate(() => {
				const selection = window.term.getSelection().trim();
				window.term.clearSelection();
				return selection;
			});
		};
		const write = filtered => page.evaluate(async filtered => {
			const { createMouseReportingFilter } = await import('/vsshWorkspace.js');
			const data = '\x1b[2J\x1b[Hcopy me\x1b[?1002h\x1b[?1006h';
			await new Promise(resolve => window.term.write(filtered ? createMouseReportingFilter()(data) : data, resolve));
		}, filtered);
		await write(true);
		const filtered = await drag();
		await write(false);
		const unfiltered = await drag();
		const disabled = await page.evaluate(async () => {
			const { DISABLE_MOUSE_MODES } = await import('/vsshWorkspace.js');
			await new Promise(resolve => window.term.write(DISABLE_MOUSE_MODES, resolve));
		}).then(drag);
		assert.deepEqual([filtered, unfiltered, disabled], ['copy me', '', 'copy me']);
	});
	assert.deepEqual(errors, []);
});
