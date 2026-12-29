/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { $, append } from '../../../base/browser/dom.js';
import { timeout } from '../../../base/common/async.js';
import { runWithFakedTimers } from '../../../base/test/common/timeTravelScheduler.js';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { HtoolsActivityBarReveal } from '../../browser/htoolsActivityBar.js';

suite('Htools activity bar reveal', () => {
	const disposables = ensureNoDisposablesAreLeakedInTestSuite();

	test('requires a full second at the edge and stays visible while the pointer is on the bar', () => runWithFakedTimers({ useFakeTimers: true }, async () => {
		const container = $('div');
		const activityBar = append(container, $('div'));
		let changes = 0;
		const revealer = disposables.add(new HtoolsActivityBarReveal(container, activityBar, () => changes++));
		const edge = container.lastElementChild!;
		const enter = () => edge.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
		const leave = () => edge.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));

		revealer.setSide('left');
		enter();
		await timeout(999);
		assert.strictEqual(revealer.revealed, false);
		leave();
		await timeout(1000);
		assert.strictEqual(changes, 0);

		enter();
		await timeout(1000);
		assert.strictEqual(revealer.revealed, true);
		leave();
		activityBar.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
		await timeout(1000);
		assert.strictEqual(revealer.revealed, true);
		activityBar.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
		await timeout(1000);
		assert.deepStrictEqual([revealer.revealed, changes], [false, 2]);
	}));
});
