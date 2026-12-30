/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ComponentsContext, createReactInlineContentSpec, useBlockNoteEditor, useComponentsContext, useEditorState, type ComponentProps } from '@blocknote/react';
import { Fragment, useEffect, useMemo, useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type ReactNode, type SetStateAction } from 'react';
import { createPortal } from 'react-dom';

export const reminderLink = '#vsmm-reminder';
export const legacyReminderId = 'legacy';

export function reminderHref(id: string): string {
	return id === legacyReminderId ? reminderLink : `${reminderLink}/${id}`;
}

export interface ReminderActions {
	read: (id: string) => Promise<number | null>;
	save: (id: string, dueAt: number | null) => Promise<void>;
	reportError: (error: unknown) => void;
	allowBrowserNotifications: boolean;
}

function localDateTime(timestamp: number): string {
	const date = new Date(timestamp);
	return new Date(timestamp - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Formats a reminder as `2026.12.30 14:00` in local time. */
function displayDateTime(timestamp: number): string {
	return localDateTime(timestamp).replaceAll('-', '.').replace('T', ' ');
}

function nextMinute(): string {
	return localDateTime(Date.now() + 60_000);
}

const dateTimeFields = [
	{ label: '연도', digits: 4, separator: '' },
	{ label: '월', digits: 2, separator: '.' },
	{ label: '일', digits: 2, separator: '.', stepMs: 86_400_000 },
	{ label: '시', digits: 2, separator: '', stepMs: 3_600_000 },
	{ label: '분', digits: 2, separator: ':', stepMs: 60_000 }
] as const;

function joinDateTime([year, month, day, hour, minute]: string[]): string {
	return `${year}-${month}-${day}T${hour}:${minute}`;
}

function normalizeDateTime(value: string): string {
	return joinDateTime(value.split(/[-T:]/).map((part, index) => part && part.padStart(dateTimeFields[index].digits, '0')));
}

function adjustDateTime(value: string, index: number, steps: number): string {
	const original = normalizeDateTime(value);
	// Adjust the local calendar fields in UTC so dragging does not skip over a daylight saving transition.
	const date = new Date(`${original}Z`);
	if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 16) !== original) {
		return value;
	}
	const field = dateTimeFields[index];
	if ('stepMs' in field) {
		date.setTime(date.getTime() + steps * field.stepMs);
	} else {
		const day = date.getUTCDate();
		date.setUTCDate(1);
		if (index === 0) {
			date.setUTCFullYear(date.getUTCFullYear() + steps);
		} else {
			date.setUTCMonth(date.getUTCMonth() + steps);
		}
		const endOfMonth = new Date(date);
		endOfMonth.setUTCMonth(date.getUTCMonth() + 1, 0);
		date.setUTCDate(Math.min(day, endOfMonth.getUTCDate()));
	}
	return date.getUTCFullYear() >= 1 && date.getUTCFullYear() <= 9999 ? date.toISOString().slice(0, 16) : value;
}

function ReminderDateFields({ value, onChange, disabled }: { value: string; onChange: Dispatch<SetStateAction<string>>; disabled: boolean }) {
	const fields = useRef<HTMLFieldSetElement>(null);
	const drag = useRef<{ pointerId: number; x: number; y: number; value: string; axis?: 'x' | 'y' }>(null);
	const parts = value.split(/[-T:]/);

	useEffect(() => {
		const element = fields.current;
		if (!element) {
			return;
		}
		let wheelIndex = -1;
		let distance = 0;
		const onWheel = (event: WheelEvent) => {
			const segment = event.target instanceof Element ? event.target.closest<HTMLInputElement>('.vsmm-reminder-segment') : null;
			if (!segment || event.ctrlKey || element.disabled || drag.current) {
				return;
			}
			event.preventDefault();
			const index = Number(segment.dataset.index);
			if (index !== wheelIndex || Math.sign(event.deltaY) !== Math.sign(distance)) {
				wheelIndex = index;
				distance = 0;
			}
			distance += event.deltaY;
			// Trackpads send many small pixel deltas, while one mouse wheel notch must move exactly one step.
			if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL && Math.abs(distance) < 40) {
				return;
			}
			const steps = -Math.sign(distance);
			distance = 0;
			if (steps) {
				onChange(current => adjustDateTime(current, index, steps));
			}
		};
		// React registers wheel listeners as passive, which cannot stop the page from scrolling.
		element.addEventListener('wheel', onWheel, { passive: false });
		return () => element.removeEventListener('wheel', onWheel);
	}, [onChange]);

	const [date, time] = normalizeDateTime(value).split('T');
	const renderSegments = (start: number, end: number) => <div className="vsmm-reminder-segments">
		{dateTimeFields.slice(start, end).map(({ label, digits, separator }, offset) => {
			const index = start + offset;
			return <Fragment key={label}>
				{separator && <span aria-hidden="true">{separator}</span>}
				<input type="text" inputMode="numeric" aria-label={label} aria-keyshortcuts="ArrowUp ArrowDown"
					className="vsmm-reminder-segment" data-index={index} size={digits} maxLength={digits} value={parts[index]}
					title={`${label} (드래그 또는 ↑/↓, 휠로 조절)`}
					onFocus={event => event.currentTarget.select()}
					onChange={event => {
						parts[index] = event.target.value.replace(/\D/g, '');
						onChange(joinDateTime(parts));
					}}
					onKeyDown={event => {
						if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
							event.preventDefault();
							onChange(adjustDateTime(value, index, event.key === 'ArrowUp' ? 1 : -1));
						}
					}}
					onPointerDown={event => {
						if (event.pointerType !== 'mouse' || event.button !== 0 || drag.current) {
							return;
						}
						event.preventDefault();
						event.currentTarget.focus();
						event.currentTarget.select();
						event.currentTarget.setPointerCapture(event.pointerId);
						drag.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, value };
					}}
					onPointerMove={event => {
						const active = drag.current;
						if (!active || active.pointerId !== event.pointerId) {
							return;
						}
						const x = event.clientX - active.x;
						const y = active.y - event.clientY;
						if (!active.axis && Math.max(Math.abs(x), Math.abs(y)) < 8) {
							return;
						}
						active.axis ??= Math.abs(x) > Math.abs(y) ? 'x' : 'y';
						const steps = Math.trunc((active.axis === 'x' ? x : y) / 8);
						onChange(steps === 0 ? active.value : adjustDateTime(active.value, index, steps));
					}}
					onLostPointerCapture={() => { drag.current = null; }} />
			</Fragment>;
		})}
	</div>;
	return <fieldset ref={fields} className="vsmm-reminder-fields" aria-label="알림 날짜와 시간" disabled={disabled}>
		<span className="vsmm-reminder-date-picker">
			<CalendarIcon />
			<input type="date" aria-label="달력으로 날짜 선택" title="달력으로 날짜 선택" value={date}
				onChange={event => {
					if (event.target.value) {
						onChange(`${event.target.value}T${time}`);
					}
				}} />
		</span>
		{renderSegments(0, 3)}
		{renderSegments(3, 5)}
	</fieldset>;
}

function CalendarIcon() {
	return <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" aria-hidden="true">
		<rect x="2.25" y="3.75" width="11.5" height="10" rx="1.5" />
		<path d="M5.25 2.25v3m5.5-3v3m-8.5 2h11.5m-8 3h.5m3.5 0h.5" />
	</svg>;
}

export function BellIcon() {
	return <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
		<path d="M8 2.25a3.75 3.75 0 0 0-3.75 3.75v2.75L3 11.25h10l-1.25-2.5V6A3.75 3.75 0 0 0 8 2.25Z" />
		<path d="M6.5 13.25a1.6 1.6 0 0 0 3 0" />
	</svg>;
}

export function ReminderFormattingToolbar({ children, onReminder }: { children: ReactNode; onReminder: (id: string) => void }) {
	const components = useComponentsContext()!;
	const editor = useBlockNoteEditor();
	const toolbarComponents = useMemo(() => {
		const Select = components.FormattingToolbar.Select;
		function ReminderSelect(props: ComponentProps['FormattingToolbar']['Select']) {
			const block = useEditorState({
				editor,
				selector: ({ editor }) => editor.getSelection()?.blocks[0] ?? editor.getTextCursorPosition().block
			});
			if (!Array.isArray(block.content)) {
				return <Select {...props} />;
			}
			const isSelected = block.content.some(item => String(item.type) === 'vsmmReminder');
			const items = isSelected ? props.items.map(item => ({ ...item, isSelected: false })) : props.items;
			return <Select {...props} items={[...items, {
				text: '알림', icon: <BellIcon />, isSelected, onClick: () => onReminder(block.id)
			}]} />;
		}
		return { ...components, FormattingToolbar: { ...components.FormattingToolbar, Select: ReminderSelect } };
	}, [components, editor, onReminder]);
	return <ComponentsContext.Provider value={toolbarComponents}>{children}</ComponentsContext.Provider>;
}

/** Moves an open dialog to a viewport position, keeping it fully visible. */
function placeDialog(dialog: HTMLDialogElement, left: number, top: number): void {
	const margin = 8;
	dialog.style.left = `${Math.max(margin, Math.min(left, window.innerWidth - dialog.offsetWidth - margin))}px`;
	dialog.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - dialog.offsetHeight - margin))}px`;
}

function ReminderDate({ id, actions }: { id: string; actions: ReminderActions }) {
	const calendar = useRef<HTMLButtonElement>(null);
	const picker = useRef<HTMLDialogElement>(null);
	const [value, setValue] = useState(nextMinute);
	const [saved, setSaved] = useState<number | null>(null);
	const [busy, setBusy] = useState(true);
	const [error, setError] = useState('');
	const [now, setNow] = useState(Date.now);
	const move = useRef<{ pointerId: number; x: number; y: number }>(null);
	const pressedOutside = useRef(false);

	useEffect(() => {
		let active = true;
		void actions.read(id).then(dueAt => {
			if (active && dueAt !== null) {
				setValue(localDateTime(dueAt));
				setSaved(dueAt);
			}
		}, error => {
			if (active) {
				setError(String(error instanceof Error ? error.message : error));
			}
		}).finally(() => {
			if (active) {
				setBusy(false);
			}
		});
		return () => { active = false; };
	}, [actions, id]);

	useEffect(() => {
		if (saved === null || saved <= now) {
			return;
		}
		const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(saved - Date.now(), 0) + 1, 2_147_483_647));
		return () => clearTimeout(timer);
	}, [saved, now]);

	function openPicker(): void {
		setValue(saved === null ? nextMinute() : localDateTime(saved));
		setError('');
		const dialog = picker.current;
		const icon = calendar.current?.getBoundingClientRect();
		if (dialog && icon) {
			dialog.showModal();
			placeDialog(dialog, icon.right + 4, icon.top);
		}
	}

	function startMove(event: ReactPointerEvent<HTMLDialogElement>): void {
		const dialog = event.currentTarget;
		const { left, right, top, bottom } = dialog.getBoundingClientRect();
		pressedOutside.current = event.target === dialog
			&& (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom);
		if (event.button !== 0 || pressedOutside.current || (event.target as Element).closest('button, input, .vsmm-reminder-segments')) {
			return;
		}
		event.preventDefault();
		dialog.setPointerCapture(event.pointerId);
		move.current = { pointerId: event.pointerId, x: event.clientX - left, y: event.clientY - top };
	}

	async function save(dueAt: number | null): Promise<void> {
		setBusy(true);
		setError('');
		try {
			await actions.save(id, dueAt);
			setSaved(dueAt);
			picker.current?.close();
		} catch (error) {
			setError(String(error instanceof Error ? error.message : error));
		} finally {
			setBusy(false);
		}
	}

	return <span className={`vsmm-reminder-inline${saved !== null && saved <= now ? ' vsmm-reminder-past' : ''}`} data-reminder-id={id} contentEditable={false}>
		<button ref={calendar} type="button" className="icon-btn vsmm-reminder-calendar" aria-haspopup="dialog" aria-label="알림 날짜 선택" title="알림 날짜 선택"
			onClick={openPicker}>
			<BellIcon />
		</button>
		{saved !== null && <time dateTime={new Date(saved).toISOString()} title="알림 날짜 선택" onClick={openPicker}>{displayDateTime(saved)}</time>}
		{createPortal(<dialog ref={picker} className="vsmm-reminder-picker" aria-label="알림 날짜 선택"
			onPointerDown={startMove}
			onClick={event => {
				// Close only when the press also began outside, so dragging out of a field keeps the picker open.
				if (pressedOutside.current && event.target === event.currentTarget) {
					event.currentTarget.close();
				}
			}}
			onPointerMove={event => {
				if (move.current?.pointerId === event.pointerId) {
					placeDialog(event.currentTarget, event.clientX - move.current.x, event.clientY - move.current.y);
				}
			}}
			onLostPointerCapture={event => {
				if (move.current?.pointerId === event.pointerId) {
					move.current = null;
				}
			}}
			onClose={() => calendar.current?.focus({ preventScroll: true })}>
			<form className="stack-gap" onSubmit={event => {
				event.preventDefault();
				if (busy) return;
				const normalized = normalizeDateTime(value);
				const dueAt = saved !== null && normalized === localDateTime(saved) ? saved : new Date(normalized).getTime();
				if (!Number.isFinite(dueAt) || localDateTime(dueAt) !== normalized) {
					setError('유효한 날짜와 시간을 선택하세요.');
					return;
				}
				if (actions.allowBrowserNotifications && Notification.permission === 'default') {
					// Browsers only show the permission prompt in response to a user action such as this one.
					void Notification.requestPermission().catch(() => undefined);
				}
				void save(dueAt);
			}}>
				<ReminderDateFields value={value} onChange={setValue} disabled={busy} />
				{error && <p className="form-error" role="alert">{error}</p>}
				<div className="btn-row">
					{saved !== null && <button type="button" className="btn small" disabled={busy} onClick={() => void save(null)}>해제</button>}
					<button type="button" className="btn small" onClick={() => picker.current?.close()}>닫기</button>
					<button type="submit" className="btn small primary" disabled={busy}>저장</button>
				</div>
			</form>
		</dialog>, document.body)}
	</span>;
}

export function createReminderInlineContent(actions: ReminderActions) {
	return createReactInlineContentSpec({ type: 'vsmmReminder', propSchema: { reminderId: { default: legacyReminderId } }, content: 'none' }, {
		render: ({ inlineContent: { props } }) => <ReminderDate key={props.reminderId} id={props.reminderId} actions={actions} />,
		toExternalHTML: ({ inlineContent: { props } }) => <a href={reminderHref(props.reminderId)}>알림</a>
	});
}
