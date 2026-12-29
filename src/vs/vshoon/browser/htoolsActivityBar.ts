/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { $, addDisposableListener, EventType, getWindow } from '../../base/browser/dom.js';
import { RunOnceScheduler } from '../../base/common/async.js';
import { Disposable, toDisposable } from '../../base/common/lifecycle.js';

export class HtoolsActivityBarReveal extends Disposable {
	private readonly edge = $('.vshoon-htools-activity-edge', { 'aria-hidden': 'true' });
	private readonly reveal = this._register(new RunOnceScheduler(() => this.setRevealed(true), 1000));
	private readonly hide = this._register(new RunOnceScheduler(() => this.setRevealed(false), 180));
	private side: 'left' | 'right' | undefined;
	private _revealed = false;

	get revealed(): boolean { return this._revealed; }

	constructor(container: HTMLElement, activityBar: HTMLElement, private readonly onChange: () => void) {
		super();
		// The native browser view leaves a three-pixel inset around its content.
		Object.assign(this.edge.style, { position: 'absolute', top: '0', bottom: '0', width: '3px', zIndex: '1', display: 'none' });
		container.appendChild(this.edge);
		this._register(toDisposable(() => this.edge.remove()));

		this._register(addDisposableListener(this.edge, 'pointerenter', event => {
			if (event.pointerType === 'mouse') {
				this.hide.cancel();
				if (!this.revealed) {
					this.reveal.schedule();
				}
			}
		}));
		this._register(addDisposableListener(this.edge, EventType.POINTER_LEAVE, () => this.leave()));
		this._register(addDisposableListener(activityBar, 'pointerenter', () => this.hide.cancel()));
		this._register(addDisposableListener(activityBar, EventType.POINTER_LEAVE, () => this.leave()));
		this._register(addDisposableListener(getWindow(container), EventType.BLUR, () => this.leave()));
	}

	setSide(side: 'left' | 'right' | undefined): void {
		if (this.side === side) {
			return;
		}
		this.side = side;
		this.reveal.cancel();
		this.hide.cancel();
		this._revealed = false;
		this.edge.style.left = side === 'left' ? '0' : '';
		this.edge.style.right = side === 'right' ? '0' : '';
		this.edge.style.display = side ? '' : 'none';
	}

	private leave(): void {
		this.reveal.cancel();
		if (this.revealed) {
			this.hide.schedule();
		}
	}

	private setRevealed(revealed: boolean): void {
		if (this.side && revealed !== this._revealed) {
			this._revealed = revealed;
			this.onChange();
		}
	}
}
