/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export type VShoonImeMode = 'korean' | 'english';

export interface IVShoonImeController {
	getMode(): Promise<VShoonImeMode | undefined>;
	setMode(mode: VShoonImeMode): Promise<void>;
}

export interface IVShoonTerminalImeDescriptor {
	readonly isEditorLocation: boolean;
	readonly isCustomPty: boolean;
	readonly isExtensionOwned: boolean;
	readonly isTransient: boolean;
}

/**
 * Recognizes VSsh SSH/WSL editor terminals so IME state memory applies only to VSsh terminals
 * without interfering with ordinary local integrated terminals.
 */
export function isVShoonSshTerminal(descriptor: IVShoonTerminalImeDescriptor): boolean {
	return descriptor.isEditorLocation && (descriptor.isCustomPty || descriptor.isTransient);
}

/**
 * Remembers each SSH terminal's Korean/English IME mode on blur (including OS window blur)
 * and restores it automatically when focus returns to that terminal.
 *
 * All native IME queries and updates are serialized through one queue so a blur's `getMode`
 * always completes before a subsequent focus's `setMode`, while stale focus restores are
 * dropped when focus has already moved elsewhere.
 */
export class VShoonTerminalImeMemory {

	private readonly remembered = new Map<string, VShoonImeMode>();
	private focusedTerminalId: string | undefined;
	private windowFocused = true;
	private focusSequence = 0;
	private queue: Promise<void> = Promise.resolve();

	constructor(
		private readonly controller: IVShoonImeController,
		private readonly isEnabled: () => boolean = () => true
	) { }

	getRememberedMode(terminalId: string): VShoonImeMode | undefined {
		return this.remembered.get(terminalId);
	}

	/** Warms up the native IME helper in the background when the first SSH terminal opens. */
	warmUp(): void {
		if (!this.isEnabled()) {
			return;
		}
		this.enqueue(async () => {
			await this.controller.getMode();
		});
	}

	onTerminalFocus(terminalId: string): void {
		this.focusedTerminalId = terminalId;
		const token = ++this.focusSequence;
		this.enqueue(async () => {
			if (!this.isEnabled() || token !== this.focusSequence || !this.windowFocused || this.focusedTerminalId !== terminalId) {
				return;
			}
			const saved = this.remembered.get(terminalId);
			if (saved) {
				await this.controller.setMode(saved);
				return;
			}
			const current = await this.controller.getMode();
			if (current && !this.remembered.has(terminalId)) {
				this.remembered.set(terminalId, current);
			}
		});
	}

	onTerminalBlur(terminalId: string): void {
		if (this.focusedTerminalId !== terminalId) {
			return;
		}
		this.focusedTerminalId = undefined;
		this.focusSequence++;
		this.enqueue(async () => {
			if (!this.isEnabled()) {
				return;
			}
			const current = await this.controller.getMode();
			if (current) {
				this.remembered.set(terminalId, current);
			}
		});
	}

	onWindowBlur(): void {
		if (!this.windowFocused) {
			return;
		}
		this.windowFocused = false;
		const terminalId = this.focusedTerminalId;
		if (!terminalId) {
			return;
		}
		this.focusSequence++;
		this.enqueue(async () => {
			if (!this.isEnabled()) {
				return;
			}
			const current = await this.controller.getMode();
			if (current) {
				this.remembered.set(terminalId, current);
			}
		});
	}

	onWindowFocus(): void {
		if (this.windowFocused) {
			return;
		}
		this.windowFocused = true;
		const terminalId = this.focusedTerminalId;
		if (!terminalId) {
			return;
		}
		const token = ++this.focusSequence;
		this.enqueue(async () => {
			if (!this.isEnabled() || token !== this.focusSequence || !this.windowFocused || this.focusedTerminalId !== terminalId) {
				return;
			}
			const saved = this.remembered.get(terminalId);
			if (saved) {
				await this.controller.setMode(saved);
			}
		});
	}

	/** Refreshes the remembered mode while the user toggles Korean/English inside the SSH terminal. */
	onTerminalInputModeMayHaveChanged(terminalId: string): void {
		if (!this.windowFocused || this.focusedTerminalId !== terminalId) {
			return;
		}
		const token = this.focusSequence;
		this.enqueue(async () => {
			if (!this.isEnabled() || token !== this.focusSequence || !this.windowFocused || this.focusedTerminalId !== terminalId) {
				return;
			}
			const current = await this.controller.getMode();
			if (current && token === this.focusSequence && this.windowFocused && this.focusedTerminalId === terminalId) {
				this.remembered.set(terminalId, current);
			}
		});
	}

	onTerminalDispose(terminalId: string): void {
		this.remembered.delete(terminalId);
		if (this.focusedTerminalId === terminalId) {
			this.focusedTerminalId = undefined;
			this.focusSequence++;
		}
	}

	/** Waits for all pending queued IME operations to settle (used by tests). */
	whenIdle(): Promise<void> {
		return this.queue;
	}

	private enqueue(task: () => Promise<void>): void {
		this.queue = this.queue.then(task, task).catch(() => undefined);
	}
}
