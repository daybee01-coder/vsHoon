/* Htools Cross-Platform PWA Client — Exact vs Hoon UI, Theme, Icons, and Interactions */

import {
	addTabToPane,
	buildClipboardImageFileName,
	computeDropZone,
	createMouseReportingFilter,
	DISABLE_MOUSE_MODES,
	disableAllBroadcastTabs,
	disableBroadcastTab,
	enableAllBroadcastTabs,
	enableBroadcastTab,
	findPaneById,
	findPaneContainingTab,
	formatTerminalPastePayload,
	getAllPanes,
	getBroadcastTargetTabIds,
	getTopRightPane,
	removeTabFromLayout,
	reorderOrMoveTab,
	sanitizeDroppedFileName,
	shouldTreatAsImagePaste,
	splitPaneWithTab,
	toggleBroadcastShiftClick
} from './vsshWorkspace.js?v=28';
import {
	analyzeSqlContext,
	extractCurrentStatement,
	findTablesNeedingColumns,
	getSqlSuggestions
} from './sqlAutocomplete.js?v=27';
import { createTerminalImeAddon } from './terminalIme.js?v=48';

// xterm.js is the default. Ghostty Web is isolated behind ?terminal=ghostty.
let ghostty;
let createGhosttyImeAddon;
if (new URLSearchParams(location.search).get('terminal') === 'ghostty') {
	try {
		const engine = await import('/vendor/ghostty/ghostty-web.js?v=0.4.0');
		({ createGhosttyImeAddon } = await import('./terminalImeGhostty.js?v=48'));
		await engine.init();
		ghostty = engine;
	} catch (error) {
		console.warn('Ghostty Web initialization failed. Using xterm.js.', error);
	}
}

function usesBracketedPaste(tab) {
	return ghostty ? Boolean(tab.opened && tab.term?.hasBracketedPaste()) : Boolean(tab.term?.modes?.bracketedPasteMode);
}

const qs = (sel, root = document) => root.querySelector(sel);
const qsa = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const params = new URLSearchParams(window.location.search);
const isEmbeddedInVshoon = params.get('embed') === 'vshoon';
if (isEmbeddedInVshoon) {
	document.body.classList.add('embed-vshoon');
}

const VALID_TABS = ['vsmm', 'vssh', 'dbconn', 'settings'];
const savedSessionTab = (() => {
	try { return sessionStorage.getItem('htools.activeTab'); } catch { return null; }
})();
let activeTab = VALID_TABS.includes(params.get('tab'))
	? params.get('tab')
	: (VALID_TABS.includes(savedSessionTab) ? savedSessionTab : 'vsmm');
let deferredInstallPrompt = null;
let toastTimer = null;
let vsmmReminderTimer;
let vsmmReminderStartupCheck;
let refreshingVsmmReminders = false;
let refreshVsmmRemindersAgain = false;
const vsmmReminderChannel = 'BroadcastChannel' in window ? new BroadcastChannel('htools.vsmm.reminders') : null;
let modalDragPos = null;
const VSSH_SESSION_STORAGE_KEY = 'htools.vssh.sessionState';
let sqlSaveTimer = null;
let settingsSqlFilesCache = [];
const settingsSqlSelectedIds = new Set();

// ── Official vs Hoon SVG Icons ────────────────────────────────────────────
const SVG_ICONS = {
	note: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M4.25 2h7.5A1.25 1.25 0 0 1 13 3.25v10.25a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 3 13.5V3.25A1.25 1.25 0 0 1 4.25 2Z"/><path d="M8.25 2v4.6l1.5-1.15 1.5 1.15V2Z"/><path d="M5.3 9.4h5.2M5.3 11.8h3.4"/></svg>',
	textNote: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M4.25 2h5.25L13 5.5v8a1.25 1.25 0 0 1-1.25 1.25h-7.5A1.25 1.25 0 0 1 3 13.5V3.25A1.25 1.25 0 0 1 4.25 2Z"/><path d="M9.25 2v3.5H13M5.3 8h5.4M5.3 10.2h5.4M5.3 12.4h3.5"/></svg>',
	chevronClosed: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4.25 9.75 8 6 11.75"/></svg>',
	chevronOpen: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.25 6 8 9.75 11.75 6"/></svg>',
	star: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.25 9.65 5.6l3.7.54-2.68 2.61.63 3.69L8 10.7l-3.3 1.74.63-3.69L2.65 6.14l3.7-.54L8 2.25Z"/></svg>',
	starFilled: '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"><path d="M8 2.25 9.65 5.6l3.7.54-2.68 2.61.63 3.69L8 10.7l-3.3 1.74.63-3.69L2.65 6.14l3.7-.54L8 2.25Z"/></svg>',
	more: '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor"><circle cx="8" cy="3.5" r="1.15"/><circle cx="8" cy="8" r="1.15"/><circle cx="8" cy="12.5" r="1.15"/></svg>',
	folder: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4.5A1.25 1.25 0 0 1 3.25 3.25H6.3l1.3 1.4h5.15A1.25 1.25 0 0 1 14 5.9v5.85A1.25 1.25 0 0 1 12.75 13h-9.5A1.25 1.25 0 0 1 2 11.75Z"/></svg>',
	terminal: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><rect x="1.75" y="2.5" width="12.5" height="11" rx="1.5"/><path d="M4.5 6.25 7 8.25 4.5 10.25M8.25 10.25h3.25"/></svg>',
	table: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="2" y="2.5" width="12" height="11" rx="1"/><path d="M2 6h12M2 9.5h12M6.5 6v7.5"/></svg>',
	view: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25"><path d="M1.75 8s2.25-4 6.25-4 6.25 4 6.25 4-2.25 4-6.25 4S1.75 8 1.75 8Z"/><circle cx="8" cy="8" r="1.75"/></svg>',
	index: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"><path d="M3 4h10M3 8h7M3 12h5"/><path d="M12.5 8.5v5m0 0-1.75-1.75M12.5 13.5l1.75-1.75"/></svg>',
	sequence: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5h8.5m0 0L8.75 2.75M11 5 8.75 7.25M13.5 11H5m0 0 2.25-2.25M5 11l2.25 2.25"/></svg>',
	routine: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 3.5 2.25 8 5.5 12.5M10.5 3.5 13.75 8l-3.25 4.5M8.8 3 7.2 13"/></svg>',
	object: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"><path d="M8 2 13.25 5v6L8 14 2.75 11V5L8 2Z"/><path d="M8 8v6M8 8l5.25-3M8 8 2.75 5"/></svg>',
	column: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3"><circle cx="8" cy="8" r="3"/></svg>',
	key: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="5.5" cy="7.5" r="2.75"/><path d="M8 7.5h6M11.5 7.5v2.25M13.5 7.5v1.75"/></svg>',
	file: '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2h5.2L13 5.8V13a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1Z"/><path d="M9 2v4h4"/></svg>',
	sql: '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.25"><ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v4c0 1.1 2.24 2 5 2s5-.9 5-2V4M3 8v4c0 1.1 2.24 2 5 2s5-.9 5-2V8"/></svg>',
	layoutSidebarOpen: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.4"/><rect x="2" y="2.5" width="4.25" height="11" fill="currentColor" stroke="none"/></svg>',
	layoutSidebarClosed: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.4"/><path d="M6.25 2.25v11.5"/></svg>',
	layoutPanelOpen: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.4"/><rect x="2" y="9.5" width="12" height="4" fill="currentColor" stroke="none"/></svg>',
	layoutPanelClosed: '<svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.25"><rect x="1.75" y="2.25" width="12.5" height="11.5" rx="1.4"/><path d="M1.75 9.75h12.5"/></svg>'
};

let lastTerminalCopiedText = '';
const terminalPrefs = {
	fontFamily: 'Consolas, "Courier New", monospace',
	fontSize: 14,
	lineHeight: 1.0,
	minimumContrastRatio: 4.5,
	mouseReporting: localStorage.getItem('htools.vssh.mouseReporting') === '1'
};

const TEMPLATE_TARGETS = {
	html: ['md', 'text'],
	md: ['html', 'text'],
	text: ['html', 'md', 'unicode', 'json'],
	unicode: ['text'],
	json: ['text']
};
const FORMAT_LABELS = { html: 'HTML', md: 'Markdown', text: '텍스트', unicode: '유니코드', json: 'JSON 객체' };
const FORMAT_PLACEHOLDERS = {
	html: '여기에 HTML 내용을 입력하세요…',
	md: '여기에 Markdown 내용을 입력하세요…',
	text: '여기에 일반 텍스트, key: value 또는 탭 구분 표 데이터를 입력하세요…',
	unicode: '여기에 유니코드 이스케이프(예: \\uAC00\\uB098\\uB2E4)를 입력하세요…',
	json: '여기에 JSON 객체를 입력하세요…'
};

// ── State ─────────────────────────────────────────────────────────────────
const state = {
	layout: { sidebarVisible: true },
	localBridge: {
		url: localStorage.getItem('htools.localBridge.url') || 'http://127.0.0.1:3081',
		token: localStorage.getItem('htools.localBridge.token') || '',
		fromVshoon: false
	},
	auth: { initialized: false, unlocked: false, info: null },
	vsmm: {
		notes: [],
		favorites: [],
		noteById: new Map(),
		sort: { by: 'name', direction: 'asc' },
		search: '',
		expanded: new Set(),
		selectedId: null,
		activeNote: null,
		tabs: [], // [{ tabId, note, dirty, autoSaveTimer, savingPromise, bn, textarea, stageEl, ... }]
		layout: null, // recursive pane / split tree (same engine as VSsh)
		activePaneId: null,
		activeTabId: null,
		draggingTabId: null,
		rowClickTimer: null,
		converterOpen: false,
		converter: { source: 'md', target: 'html', preserveAscii: false, viewMode: 'code', output: '', previewHtml: '' },
		inlineEdit: null, // { action: 'newNote'|'newChildNote'|'rename', id, name, format }
		clipboard: null, // { mode: 'copy'|'cut', ids: [] }
		draggingId: null,
		wasBlurred: false,
		checkingExternal: false,
		ignoredRevs: new Map(),
		floatingWindows: [], // [{ winId, note, dirty, autoSaveTimer, savingPromise, bn, textarea, el, rect, maximized, minimized, zIndex, ... }]
		windowZCounter: 1
	},
	vssh: {
		folders: [],
		sessions: [],
		search: '',
		selectedSessionId: null,
		selectedFolderId: null,
		tabs: [], // { tabId, kind: 'ssh'|'file', sessionId, title, ... }
		layout: null, // recursive pane / split tree
		activePaneId: null,
		activeTabId: null,
		broadcastTabIds: new Set(), // SSH tabIds with sync/broadcast input enabled
		draggingTabId: null,
		sftpVisible: false,
		sftpShowHidden: false,
		sftpPathBySession: new Map(),
		sftpEntries: [],
		sftpSelectedPaths: new Set(),
		sftpLastSelectedPath: null,
		sftpRenamingPath: null,
		sftpSort: { by: 'name', direction: 'asc' },
		sftpDraggingPaths: [],
		localPaneVisible: localStorage.getItem('htools.sftp.localVisible') !== '0',
		localPath: '.',
		localParentPath: null,
		localIsWindows: false,
		localEntries: [],
		localSelectedPaths: new Set(),
		localLastSelectedPath: null,
		localRenamingPath: null,
		localSort: { by: 'name', direction: 'asc' },
		localDraggingPaths: [],
		collapsedFolders: new Set(loadLocalJson('htools.vssh.collapsedFolders', [])),
		draggingTreeItem: null,
		clipboard: null // { mode: 'copy'|'cut', session }
	},
	dbconn: {
		folders: [],
		profiles: [],
		search: '',
		selectedFolder: '',
		activeProfileId: null,
		connectedProfileIds: new Set(),
		maxRows: Number(localStorage.getItem('htools.db.maxRows')) || 1000,
		collapsedFolders: new Set(loadLocalJson('htools.db.collapsedFolders', [])),
		draggingTreeItem: null,
		expandedProfiles: new Set(),
		expandedSchemas: new Set(),
		expandedCategories: new Set(),
		expandedTables: new Set(),
		selectedObjects: new Map(), // key -> { profileId, schema, name, kind, table?, dropArguments? }
		lastSelectedObjectKey: null,
		visibleObjectOrder: [], // [{ key, ref }]
		catalogs: new Map(), // profileId -> catalog
		columnsCache: new Map(), // `${profileId}::${schema}.${table}` -> columns
		sqlTabs: [], // { id, title, sql, profileId }
		activeSqlTabId: null,
		resultTabs: [], // { id, title, result, error, pinned, sortCol, sortDir, selectedRows: Set, selectedCell }
		activeResultTabId: null,
		resultsVisible: true,
		history: loadLocalJson('htools.db.history', []),
		clipboardProfile: null
	}
};

function loadLocalJson(key, fallback) {
	try {
		const raw = localStorage.getItem(key);
		return raw ? JSON.parse(raw) : fallback;
	} catch {
		return fallback;
	}
}

function normalizeLines(text) {
	return String(text ?? '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}

async function copyTextToClipboard(text) {
	if (!text) return false;
	lastTerminalCopiedText = text;
	try {
		if (navigator.clipboard?.writeText) {
			await navigator.clipboard.writeText(text);
			return true;
		}
	} catch {
		// Fall through to execCommand fallback for non-HTTPS LAN origins
	}
	try {
		const ta = document.createElement('textarea');
		ta.value = text;
		ta.setAttribute('readonly', '');
		ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
		document.body.appendChild(ta);
		ta.select();
		const ok = document.execCommand('copy');
		ta.remove();
		return ok;
	} catch {
		return false;
	}
}

async function readTextFromClipboard() {
	try {
		if (navigator.clipboard?.readText) {
			const text = await navigator.clipboard.readText();
			if (text) return text;
		}
	} catch {
		// Non-HTTPS or blocked clipboard-read permission -> fallback to last copied selection
	}
	return lastTerminalCopiedText || '';
}

// ── API Helper ────────────────────────────────────────────────────────────
async function api(path, options = {}) {
	const init = {
		credentials: 'include',
		headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
		...options
	};
	if (init.body && typeof init.body === 'object' && !(init.body instanceof Uint8Array) && !(init.body instanceof ArrayBuffer) && !(init.body instanceof Blob)) {
		init.body = JSON.stringify(init.body);
	}
	const res = await fetch(path, init);
	const contentType = res.headers.get('content-type') || '';
	const data = contentType.includes('application/json') ? await res.json() : await res.text();
	if (!res.ok) {
		if (res.status === 401 && !path.startsWith('/api/auth/')) {
			showAuthScreen(state.auth.initialized);
		}
		const err = new Error(typeof data === 'object' && data?.error ? data.error : `요청 실패 (${res.status})`);
		err.status = res.status;
		throw err;
	}
	return data;
}

const vsmmImages = {
	async saveImage(data) {
		return (await api('/api/vsmm/image', { method: 'PUT', body: { data } })).url;
	},
	async readImage(url) {
		return (await api('/api/vsmm/image?url=' + encodeURIComponent(url))).data;
	},
	imageError() {
		toast('이미지를 첨부하지 못했습니다. 50 MiB 이하의 PNG, JPEG, GIF, WebP 파일을 사용하세요.');
	}
};

function toast(message) {
	const el = qs('#toast');
	el.textContent = message;
	el.hidden = false;
	clearTimeout(toastTimer);
	toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

function closeDrawer() {
	qsa('.sidebar.drawer-open').forEach(el => el.classList.remove('drawer-open'));
	qs('#drawer-backdrop').classList.remove('open');
	qs('#drawer-backdrop').hidden = true;
}

function toggleDrawer() {
	const sidebar = qs(`.sidebar[data-drawer="${activeTab}"]`);
	if (!sidebar) return;
	const open = !sidebar.classList.contains('drawer-open');
	closeDrawer();
	if (open) {
		sidebar.classList.add('drawer-open');
		const backdrop = qs('#drawer-backdrop');
		backdrop.hidden = false;
		backdrop.classList.add('open');
	}
}

// ── Internal Modals (Transparent backdrop, never closes on outside click, draggable) ─
function applyModalPosition() {
	const dialog = qs('#modal-backdrop .modal-dialog');
	if (!dialog) return;
	if (!modalDragPos) {
		dialog.classList.remove('positioned');
		dialog.style.left = '';
		dialog.style.top = '';
		return;
	}
	dialog.classList.add('positioned');
	const rect = dialog.getBoundingClientRect();
	const w = rect.width || 420;
	const h = rect.height || 240;
	const left = Math.max(8, Math.min(window.innerWidth - Math.min(w, 120), modalDragPos.left));
	const top = Math.max(8, Math.min(window.innerHeight - Math.min(h, 60), modalDragPos.top));
	modalDragPos = { left, top };
	dialog.style.left = `${Math.round(left)}px`;
	dialog.style.top = `${Math.round(top)}px`;
}

function initModalDragging() {
	const header = qs('#modal-backdrop .modal-header');
	const dialog = qs('#modal-backdrop .modal-dialog');
	if (!header || !dialog) return;
	let pointerId = null;
	let offsetX = 0;
	let offsetY = 0;

	header.title = '드래그하여 위치 이동 (더블클릭: 가운데 정렬)';
	header.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		if (e.target instanceof Element && e.target.closest('button, input, select, a')) return;
		e.preventDefault();
		const rect = dialog.getBoundingClientRect();
		dialog.classList.add('positioned');
		dialog.style.left = `${Math.round(rect.left)}px`;
		dialog.style.top = `${Math.round(rect.top)}px`;
		modalDragPos = { left: rect.left, top: rect.top };
		offsetX = e.clientX - rect.left;
		offsetY = e.clientY - rect.top;
		pointerId = e.pointerId;
		header.setPointerCapture(pointerId);
	});
	header.addEventListener('pointermove', e => {
		if (pointerId !== e.pointerId) return;
		const rect = dialog.getBoundingClientRect();
		const maxLeft = Math.max(8, window.innerWidth - Math.min(rect.width, 120));
		const maxTop = Math.max(8, window.innerHeight - 48);
		const left = Math.max(8 - Math.max(0, rect.width - 120), Math.min(maxLeft, e.clientX - offsetX));
		const top = Math.max(8, Math.min(maxTop, e.clientY - offsetY));
		modalDragPos = { left, top };
		dialog.style.left = `${Math.round(left)}px`;
		dialog.style.top = `${Math.round(top)}px`;
	});
	const endDrag = e => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		if (header.hasPointerCapture(e.pointerId)) header.releasePointerCapture(e.pointerId);
	};
	header.addEventListener('pointerup', endDrag);
	header.addEventListener('pointercancel', endDrag);
	header.addEventListener('dblclick', e => {
		if (e.target instanceof Element && e.target.closest('button')) return;
		modalDragPos = null;
		applyModalPosition();
	});
}

function openModal(title, renderFn) {
	qs('#modal-title').textContent = title;
	qs('#modal-close').onclick = null;
	const body = qs('#modal-body');
	body.replaceChildren();
	renderFn(body, closeModal);
	qs('#modal-backdrop').hidden = false;
	requestAnimationFrame(applyModalPosition);
}

function closeModal() {
	qs('#modal-backdrop').hidden = true;
	qs('#modal-body').replaceChildren();
}

function openConfirmModal({ title, message, confirmLabel = '확인', cancelLabel = '취소', danger = false }) {
	return new Promise(resolve => {
		let settled = false;
		const finish = val => {
			if (settled) return;
			settled = true;
			closeModal();
			resolve(val);
		};
		openModal(title, body => {
			body.innerHTML = `
				<div class="stack-gap">
					<p id="m-confirm-msg" style="margin:0;line-height:1.55"></p>
					<div class="btn-row" style="justify-content:flex-end">
						<button type="button" class="btn" id="m-cancel"></button>
						<button type="button" class="btn ${danger ? 'danger' : 'primary'}" id="m-ok"></button>
					</div>
				</div>`;
			qs('#m-confirm-msg', body).textContent = message;
			qs('#m-cancel', body).textContent = cancelLabel;
			qs('#m-ok', body).textContent = confirmLabel;
			qs('#m-cancel', body).addEventListener('click', () => finish(false));
			qs('#m-ok', body).addEventListener('click', () => finish(true));
			qs('#modal-close').onclick = () => finish(false);
			qs('#m-ok', body).focus();
		});
	});
}

function openThreeWayModal({ title, message, primaryLabel, secondaryLabel, cancelLabel = '취소' }) {
	return new Promise(resolve => {
		let settled = false;
		const finish = val => {
			if (settled) return;
			settled = true;
			closeModal();
			resolve(val);
		};
		openModal(title, body => {
			body.innerHTML = `
				<div class="stack-gap">
					<p id="m-3way-msg" style="margin:0;line-height:1.55"></p>
					<div class="btn-row" style="justify-content:flex-end">
						<button type="button" class="btn" id="m-cancel"></button>
						<button type="button" class="btn danger" id="m-secondary"></button>
						<button type="button" class="btn primary" id="m-primary"></button>
					</div>
				</div>`;
			qs('#m-3way-msg', body).textContent = message;
			qs('#m-cancel', body).textContent = cancelLabel;
			qs('#m-secondary', body).textContent = secondaryLabel;
			qs('#m-primary', body).textContent = primaryLabel;
			qs('#m-cancel', body).addEventListener('click', () => finish('cancel'));
			qs('#m-secondary', body).addEventListener('click', () => finish('secondary'));
			qs('#m-primary', body).addEventListener('click', () => finish('primary'));
			qs('#modal-close').onclick = () => finish('cancel');
			qs('#m-primary', body).focus();
		});
	});
}

function openPromptModal({ title, label, value = '', placeholder = '', confirmLabel = '확인' }) {
	return new Promise(resolve => {
		let settled = false;
		const finish = val => {
			if (settled) return;
			settled = true;
			closeModal();
			resolve(val);
		};
		openModal(title, body => {
			body.innerHTML = `
				<form class="stack-gap">
					<label class="field"><span id="m-prompt-label"></span><input id="m-prompt-input" required></label>
					<div class="btn-row" style="justify-content:flex-end">
						<button type="button" class="btn" id="m-cancel">취소</button>
						<button type="submit" class="btn primary" id="m-ok"></button>
					</div>
				</form>`;
			qs('#m-prompt-label', body).textContent = label;
			const input = qs('#m-prompt-input', body);
			input.value = value;
			input.placeholder = placeholder;
			qs('#m-ok', body).textContent = confirmLabel;
			qs('#m-cancel', body).addEventListener('click', () => finish(null));
			qs('#modal-close').onclick = () => finish(null);
			qs('form', body).addEventListener('submit', e => {
				e.preventDefault();
				finish(input.value.trim());
			});
			setTimeout(() => { input.focus(); input.select(); }, 10);
		});
	});
}

// ── Context Menu (Replaces Browser Right-Click Menu Everywhere) ───────────
function showContextMenu(x, y, items) {
	const menu = qs('#context-menu');
	menu.replaceChildren();
	for (const item of items) {
		if (item === 'divider') {
			menu.append(document.createElement('hr'));
			continue;
		}
		const btn = document.createElement('button');
		btn.type = 'button';
		const labelSpan = document.createElement('span');
		labelSpan.textContent = item.label;
		btn.append(labelSpan);
		if (item.shortcut) {
			const kbd = document.createElement('span');
			kbd.className = 'menu-kbd';
			kbd.textContent = item.shortcut;
			btn.append(kbd);
		}
		if (item.danger) btn.className = 'danger';
		if (item.disabled) {
			btn.disabled = true;
			btn.classList.add('disabled');
		} else {
			btn.addEventListener('click', () => {
				hideContextMenu();
				item.onClick();
			});
		}
		menu.append(btn);
	}
	menu.hidden = false;
	const rect = menu.getBoundingClientRect();
	menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - rect.width - 6))}px`;
	menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - rect.height - 6))}px`;
}

function hideContextMenu() {
	qs('#context-menu').hidden = true;
}

// ── Theme & Light/Dark SSH Terminal Synchronization ───────────────────────
function isLightThemeActive() {
	return document.documentElement.classList.contains('theme-light') || document.body.classList.contains('theme-light');
}

function getTerminalTheme() {
	// Read from document.body so both :root live overrides and .theme-light tokens resolve accurately
	const cs = getComputedStyle(document.body);
	const isLight = isLightThemeActive();
	const cssVar = (name, fallback) => cs.getPropertyValue(name).trim() || fallback;
	const bg = cssVar('--vscode-terminal-background', cssVar('--vscode-editor-background', isLight ? '#ffffff' : '#1f1f1f'));
	const fg = cssVar('--vscode-terminal-foreground', cssVar('--vscode-editor-foreground', isLight ? '#3b3b3b' : '#cccccc'));

	if (isLight) {
		return {
			background: bg,
			foreground: fg,
			cursor: cssVar('--vscode-terminalCursor-foreground', '#3b3b3b'),
			cursorAccent: bg,
			selectionBackground: cssVar('--vscode-terminal-selectionBackground', 'rgba(173, 214, 255, 0.7)'),
			selectionInactiveBackground: cssVar('--vscode-terminal-inactiveSelectionBackground', '#e5ebf1'),
			black: cssVar('--vscode-terminal-ansiBlack', '#000000'),
			red: cssVar('--vscode-terminal-ansiRed', '#cd3131'),
			green: cssVar('--vscode-terminal-ansiGreen', '#107c10'),
			yellow: cssVar('--vscode-terminal-ansiYellow', '#949800'),
			blue: cssVar('--vscode-terminal-ansiBlue', '#0451a5'),
			magenta: cssVar('--vscode-terminal-ansiMagenta', '#bc05bc'),
			cyan: cssVar('--vscode-terminal-ansiCyan', '#0598bc'),
			white: cssVar('--vscode-terminal-ansiWhite', '#555555'),
			brightBlack: cssVar('--vscode-terminal-ansiBrightBlack', '#666666'),
			brightRed: cssVar('--vscode-terminal-ansiBrightRed', '#cd3131'),
			brightGreen: cssVar('--vscode-terminal-ansiBrightGreen', '#14ce14'),
			brightYellow: cssVar('--vscode-terminal-ansiBrightYellow', '#b5ba00'),
			brightBlue: cssVar('--vscode-terminal-ansiBrightBlue', '#0451a5'),
			brightMagenta: cssVar('--vscode-terminal-ansiBrightMagenta', '#bc05bc'),
			brightCyan: cssVar('--vscode-terminal-ansiBrightCyan', '#0598bc'),
			brightWhite: cssVar('--vscode-terminal-ansiBrightWhite', '#a5a5a5')
		};
	}

	return {
		background: bg,
		foreground: fg,
		cursor: cssVar('--vscode-terminalCursor-foreground', '#cccccc'),
		cursorAccent: bg,
		selectionBackground: cssVar('--vscode-terminal-selectionBackground', 'rgba(38, 79, 120, 0.7)'),
		selectionInactiveBackground: cssVar('--vscode-terminal-inactiveSelectionBackground', '#3a3d41'),
		black: cssVar('--vscode-terminal-ansiBlack', '#000000'),
		red: cssVar('--vscode-terminal-ansiRed', '#cd3131'),
		green: cssVar('--vscode-terminal-ansiGreen', '#0dbc79'),
		yellow: cssVar('--vscode-terminal-ansiYellow', '#e5e510'),
		blue: cssVar('--vscode-terminal-ansiBlue', '#2472c8'),
		magenta: cssVar('--vscode-terminal-ansiMagenta', '#bc3fbc'),
		cyan: cssVar('--vscode-terminal-ansiCyan', '#11a8cd'),
		white: cssVar('--vscode-terminal-ansiWhite', '#e5e5e5'),
		brightBlack: cssVar('--vscode-terminal-ansiBrightBlack', '#666666'),
		brightRed: cssVar('--vscode-terminal-ansiBrightRed', '#f14c4c'),
		brightGreen: cssVar('--vscode-terminal-ansiBrightGreen', '#23d18b'),
		brightYellow: cssVar('--vscode-terminal-ansiBrightYellow', '#f5f543'),
		brightBlue: cssVar('--vscode-terminal-ansiBrightBlue', '#3b8eea'),
		brightMagenta: cssVar('--vscode-terminal-ansiBrightMagenta', '#d670d6'),
		brightCyan: cssVar('--vscode-terminal-ansiBrightCyan', '#29b8db'),
		brightWhite: cssVar('--vscode-terminal-ansiBrightWhite', '#e5e5e5')
	};
}

function getEffectiveTerminalFontFamily() {
	const cs = getComputedStyle(document.body);
	return terminalPrefs.fontFamily
		|| cs.getPropertyValue('--vscode-editor-font-family').trim()
		|| 'Consolas, "Courier New", monospace';
}

function syncTerminalThemes() {
	const theme = getTerminalTheme();
	const fontFamily = getEffectiveTerminalFontFamily();
	const fontSize = window.innerWidth <= 768 ? Math.min(13, terminalPrefs.fontSize) : terminalPrefs.fontSize;
	for (const tab of state.vssh.tabs) {
		if (tab.term) {
			tab.term.options.theme = theme;
			tab.term.options.fontFamily = fontFamily;
			tab.term.options.fontSize = fontSize;
			tab.term.options.lineHeight = terminalPrefs.lineHeight;
			tab.term.options.minimumContrastRatio = terminalPrefs.minimumContrastRatio;
			if (tab.container) tab.container.style.background = theme.background;
			try {
				tab.fitAddon?.fit();
				tab.term.refresh?.(0, Math.max(0, tab.term.rows - 1));
			} catch { /* ignore */ }
		}
	}
	const light = isLightThemeActive();
	for (const tab of state.vsmm.tabs) {
		tab.bn?.setTheme(light);
	}
	for (const win of state.vsmm.floatingWindows) {
		win.bn?.setTheme(light);
	}
	const cs = getComputedStyle(document.body);
	const metaTheme = qs('meta[name="theme-color"]');
	const titleBg = cs.getPropertyValue('--vscode-titleBar-activeBackground').trim();
	if (metaTheme && titleBg) {
		metaTheme.setAttribute('content', titleBg);
	}
}

function applyTheme(mode) {
	const light = mode === 'light';
	document.documentElement.classList.toggle('theme-light', light);
	document.body.classList.toggle('theme-light', light);
	// Clear any stale inline --vscode-* overrides when toggling manually in standalone mode
	if (!isEmbeddedInVshoon) {
		document.documentElement.removeAttribute('style');
	}
	localStorage.setItem('htools.theme', light ? 'light' : 'dark');
	syncTerminalThemes();
}

function applyLiveVshoonTheme(payload) {
	if (!payload || typeof payload !== 'object') return;
	if (typeof payload.isLight === 'boolean') {
		document.documentElement.classList.toggle('theme-light', payload.isLight);
		document.body.classList.toggle('theme-light', payload.isLight);
	}
	if (payload.terminalPrefs && typeof payload.terminalPrefs === 'object') {
		if (typeof payload.terminalPrefs.fontFamily === 'string' && payload.terminalPrefs.fontFamily.trim()) {
			terminalPrefs.fontFamily = payload.terminalPrefs.fontFamily.trim();
		}
		if (Number.isFinite(payload.terminalPrefs.fontSize) && payload.terminalPrefs.fontSize >= 8) {
			terminalPrefs.fontSize = payload.terminalPrefs.fontSize;
		}
		if (Number.isFinite(payload.terminalPrefs.lineHeight) && payload.terminalPrefs.lineHeight >= 0.8) {
			terminalPrefs.lineHeight = payload.terminalPrefs.lineHeight;
		}
		if (Number.isFinite(payload.terminalPrefs.minimumContrastRatio) && payload.terminalPrefs.minimumContrastRatio >= 1) {
			terminalPrefs.minimumContrastRatio = payload.terminalPrefs.minimumContrastRatio;
		}
	}
	if (payload.vars && typeof payload.vars === 'object') {
		const rootStyle = document.documentElement.style;
		for (const [key, val] of Object.entries(payload.vars)) {
			if (key.startsWith('--vscode-') && typeof val === 'string' && val.trim()) {
				rootStyle.setProperty(key, val.trim());
			}
		}
		const termBg = payload.vars['--vscode-terminal-background'] || payload.vars['--vscode-editor-background'];
		const termFg = payload.vars['--vscode-terminal-foreground'] || payload.vars['--vscode-editor-foreground'];
		if (termBg) rootStyle.setProperty('--vscode-terminal-background', termBg);
		if (termFg) rootStyle.setProperty('--vscode-terminal-foreground', termFg);
	}
	syncTerminalThemes();
}

function initTheme() {
	const paramTheme = params.get('theme');
	const saved = paramTheme || localStorage.getItem('htools.theme');
	if (saved === 'light' || saved === 'dark') {
		applyTheme(saved);
	} else {
		// Default to Light Modern matching bright vs Hoon appearance unless OS/user chose dark
		applyTheme(window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
	}
	window.addEventListener('message', event => {
		if (event.data && event.data.type === 'vshoon-theme') {
			applyLiveVshoonTheme(event.data);
		} else if (event.data && event.data.type === 'vshoon-local-bridge' && typeof event.data.url === 'string' && typeof event.data.token === 'string') {
			state.localBridge.url = event.data.url.replace(/\/+$/, '');
			state.localBridge.token = event.data.token;
			state.localBridge.fromVshoon = true;
			syncLocalBridgeSettingsUi();
			connectPendingRestoredWslTabs();
			syncLocalSftpPaneVisibility(state.vssh.sftpVisible);
			void syncLocalWslSessionsIntoTree();
			void restorePendingLocalDbConnections();
		}
	});
	if (isEmbeddedInVshoon && window.parent && window.parent !== window) {
		window.parent.postMessage({ type: 'htools-ready' }, '*');
	}
}

function isStandalonePwa() {
	return Boolean(
		window.matchMedia?.('(display-mode: standalone)')?.matches
		|| window.navigator.standalone === true
	);
}

function isIosSafari() {
	const ua = navigator.userAgent || '';
	const isIos = /iP(hone|ad|od)/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
	const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
	return isIos && isSafari;
}

function updatePwaInstallUi() {
	const installed = isStandalonePwa();
	const btnSettings = qs('#btn-pwa-install');
	const btnTop = qs('#btn-pwa-install-top');
	const statusEl = qs('#settings-pwa-status');
	const card = qs('#settings-pwa-card');

	if (isEmbeddedInVshoon) {
		if (btnTop) btnTop.hidden = true;
		if (card && statusEl) {
			statusEl.textContent = 'vs Hoon 내장 모드로 실행 중 (웹 브라우저에서 열면 PWA로 설치 가능)';
		}
		if (btnSettings) btnSettings.hidden = true;
		return;
	}

	if (installed) {
		if (btnTop) btnTop.hidden = true;
		if (btnSettings) {
			btnSettings.hidden = false;
			btnSettings.disabled = true;
			btnSettings.textContent = 'PWA 앱으로 실행 중';
		}
		if (statusEl) statusEl.textContent = '✓ 독립 PWA 앱으로 설치되어 실행 중입니다';
		return;
	}

	// Only show mobile quick install button when the browser's native install prompt is ready
	if (btnTop) btnTop.hidden = !deferredInstallPrompt;
	if (btnSettings) {
		btnSettings.hidden = false;
		btnSettings.disabled = false;
		btnSettings.textContent = deferredInstallPrompt ? '이 기기에 PWA 앱 즉시 설치' : 'PWA 앱 설치 방법 보기';
	}
	if (statusEl) {
		if (deferredInstallPrompt) {
			statusEl.textContent = '● 브라우저 주소창(⊕) 또는 아래 버튼으로 원클릭 설치 가능';
		} else if (isIosSafari()) {
			statusEl.textContent = 'iOS Safari: 공유(□↑) → 홈 화면에 추가';
		} else if (!window.isSecureContext) {
			statusEl.textContent = `HTTP 원격 접속 (${location.origin}) — HTTPS 적용 시 주소창 설치·URL 숨김 지원`;
		} else {
			statusEl.textContent = '브라우저 주소창 우측 설치(⊕) 아이콘 또는 메뉴에서 설치 가능';
		}
	}
}

function openPwaInstallGuideModal() {
	const origin = location.origin;
	const insecure = !window.isSecureContext;
	const ios = isIosSafari();
	openModal('PWA 앱 설치 안내', (body, close) => {
		let html = '<div class="stack-gap" style="font-size:12.5px;line-height:1.6">';
		if (isStandalonePwa()) {
			html += '<p style="margin:0">이미 독립 PWA 앱으로 설치되어 실행 중입니다.</p>';
		} else if (ios) {
			html += `
				<p style="margin:0"><strong>iPhone / iPad (Safari) 설치 방법</strong></p>
				<ol style="margin:0;padding-left:18px">
					<li>Safari 하단(또는 상단)의 <strong>공유(□↑)</strong> 버튼을 탭하세요.</li>
					<li>메뉴에서 <strong>홈 화면에 추가</strong>를 선택하세요.</li>
					<li>우측 상단 <strong>추가</strong>를 누르면 독립 앱 아이콘이 생성됩니다.</li>
				</ol>`;
		} else if (insecure) {
			html += `
				<p style="margin:0">현재 <code>${origin}</code>은 <strong>HTTP 원격 주소</strong>로 접속 중이어서 브라우저 정책상 원클릭 설치 프롬프트가 비활성화됩니다.</p>
				<p style="margin:0"><strong>설치 방법 (택 1):</strong></p>
				<ol style="margin:0;padding-left:18px">
					<li><strong>권장 (HTTPS / 리버스 프록시):</strong> HTTPS로 접속하거나 같은 PC에서 <code>http://localhost:3080</code>으로 열면 원클릭 설치가 바로 동작합니다.</li>
					<li><strong>Edge / Chrome 수동 설치:</strong> 브라우저 우측 상단 메뉴(<code>⋯</code> / <code>⋮</code>) → <strong>앱</strong> → <strong>이 사이트를 앱으로 설치</strong>를 선택하세요.</li>
					<li><strong>LAN HTTP에서 원클릭 허용 (Chrome/Edge):</strong> 주소창에 <code>chrome://flags/#unsafely-treat-insecure-origin-as-secure</code>를 열고 아래 주소를 추가한 뒤 브라우저를 재시작하세요.</li>
				</ol>
				<div class="token-row">
					<input type="text" id="m-pwa-origin" readonly>
					<button type="button" class="btn small primary" id="m-pwa-copy-origin">주소 복사</button>
				</div>`;
		} else {
			html += `
				<p style="margin:0"><strong>PC (Chrome / Edge) · Android 설치 방법</strong></p>
				<ol style="margin:0;padding-left:18px">
					<li>브라우저 주소창 우측 끝의 <strong>앱 설치(⊕)</strong> 아이콘을 클릭하세요.</li>
					<li>아이콘이 보이지 않으면 브라우저 메뉴(<code>⋮</code> / <code>⋯</code>) → <strong>전송, 저장 및 공유 / 앱</strong> → <strong>페이지(사이트)를 앱으로 설치</strong>를 선택하세요.</li>
				</ol>`;
		}
		html += '<div class="btn-row" style="justify-content:flex-end"><button type="button" class="btn primary" id="m-pwa-close">확인</button></div></div>';
		body.innerHTML = html;
		const origInput = qs('#m-pwa-origin', body);
		if (origInput) {
			origInput.value = origin;
			qs('#m-pwa-copy-origin', body)?.addEventListener('click', () => {
				void copyTextToClipboard(origin);
				toast(`주소를 복사했습니다: ${origin}`);
			});
		}
		qs('#m-pwa-close', body).addEventListener('click', close);
	});
}

function initPwa() {
	if ('serviceWorker' in navigator) {
		navigator.serviceWorker.register('/sw.js').catch(() => undefined);
	}
	window.addEventListener('beforeinstallprompt', event => {
		event.preventDefault();
		deferredInstallPrompt = event;
		updatePwaInstallUi();
	});
	window.addEventListener('appinstalled', () => {
		deferredInstallPrompt = null;
		updatePwaInstallUi();
		toast('Htools PWA 앱이 설치되었습니다.');
	});
	const triggerInstall = async () => {
		if (deferredInstallPrompt) {
			deferredInstallPrompt.prompt();
			const choice = await deferredInstallPrompt.userChoice;
			if (choice?.outcome === 'accepted') {
				deferredInstallPrompt = null;
			}
			updatePwaInstallUi();
			return;
		}
		openPwaInstallGuideModal();
	};
	qs('#btn-pwa-install')?.addEventListener('click', triggerInstall);
	qs('#btn-pwa-install-top')?.addEventListener('click', triggerInstall);
	qs('#btn-pwa-guide')?.addEventListener('click', openPwaInstallGuideModal);
	updatePwaInstallUi();
}

// ── Reusable Horizontal & Vertical Splitters (with persistence) ───────────
function attachHorizontalSplitter(splitter, targetPane, container, options = {}) {
	const { fromBottom = true, minPx = 100, defaultPx = null, storageKey = null, onResize } = options;
	let startY = 0;
	let startHeight = 0;
	let pointerId = null;

	if (storageKey) {
		const saved = Number(localStorage.getItem(storageKey));
		if (Number.isFinite(saved) && saved >= minPx) {
			targetPane.style.flex = `0 0 ${Math.round(saved)}px`;
		}
	}

	splitter.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		startY = e.clientY;
		startHeight = targetPane.getBoundingClientRect().height;
		splitter.classList.add('dragging');
		splitter.setPointerCapture(pointerId);
	});
	splitter.addEventListener('pointermove', e => {
		if (pointerId !== e.pointerId) return;
		const delta = e.clientY - startY;
		const raw = fromBottom ? startHeight - delta : startHeight + delta;
		const maxPx = Math.max(minPx, container.getBoundingClientRect().height - 90);
		const clamped = Math.round(Math.min(Math.max(minPx, raw), maxPx));
		targetPane.style.flex = `0 0 ${clamped}px`;
		if (storageKey) localStorage.setItem(storageKey, String(clamped));
		onResize?.();
	});
	const done = e => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitter.classList.remove('dragging');
		if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
		onResize?.();
	};
	splitter.addEventListener('pointerup', done);
	splitter.addEventListener('pointercancel', done);
	splitter.addEventListener('dblclick', () => {
		targetPane.style.flex = defaultPx ? `0 0 ${defaultPx}px` : '';
		if (storageKey) localStorage.removeItem(storageKey);
		onResize?.();
	});
}

function initSidebarSplitters() {
	const shell = qs('#app-shell');
	const saved = Number(localStorage.getItem('htools.sidebarWidth'));
	if (Number.isFinite(saved) && saved >= 160) {
		shell.style.setProperty('--sidebar-width', `${Math.round(saved)}px`);
	}
	qsa('[data-sidebar-splitter]').forEach(splitter => {
		let startX = 0;
		let startWidth = 264;
		let pointerId = null;

		splitter.addEventListener('pointerdown', e => {
			if (e.button !== 0) return;
			e.preventDefault();
			const sidebar = splitter.previousElementSibling;
			if (!sidebar) return;
			pointerId = e.pointerId;
			startX = e.clientX;
			startWidth = sidebar.getBoundingClientRect().width;
			splitter.classList.add('dragging');
			splitter.setPointerCapture(pointerId);
		});
		splitter.addEventListener('pointermove', e => {
			if (pointerId !== e.pointerId) return;
			const maxW = Math.max(240, Math.round(window.innerWidth * 0.6));
			const clamped = Math.round(Math.min(Math.max(160, startWidth + (e.clientX - startX)), maxW));
			shell.style.setProperty('--sidebar-width', `${clamped}px`);
			localStorage.setItem('htools.sidebarWidth', String(clamped));
			fitActiveSshTerminal();
		});
		const done = e => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			splitter.classList.remove('dragging');
			if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
			fitActiveSshTerminal();
		};
		splitter.addEventListener('pointerup', done);
		splitter.addEventListener('pointercancel', done);
		splitter.addEventListener('dblclick', () => {
			shell.style.setProperty('--sidebar-width', '264px');
			localStorage.removeItem('htools.sidebarWidth');
			fitActiveSshTerminal();
		});
	});
}

// ── Auth Flow ─────────────────────────────────────────────────────────────
function showAuthScreen(initialized) {
	closeAllVsmmTabs();
	closeAllVsmmFloatingWindows();
	state.auth.initialized = initialized;
	state.auth.unlocked = false;
	clearTimeout(vsmmReminderTimer);
	vsmmReminderStartupCheck = undefined;
	qs('#vsmm-reminder-notifications').replaceChildren();
	qs('#app-shell').hidden = true;
	qs('#auth-screen').hidden = false;
	qs('#auth-confirm-wrap').hidden = initialized;
	qs('#auth-confirm').required = !initialized;
	qs('#auth-desc').textContent = initialized
		? '마스터 암호를 입력하면 암호화된 VSsh·DBConn 접속정보를 복호화해 목록을 표시합니다.'
		: '최초 접속입니다. VSsh·DBConn 접속정보를 암호화해 보관할 마스터 암호를 설정하세요.';
	qs('#auth-submit').textContent = initialized ? '접속 및 복호화' : '마스터 암호 설정 후 시작';
	qs('#auth-error').hidden = true;
	qs('#auth-password').value = '';
	qs('#auth-confirm').value = '';
	setTimeout(() => qs('#auth-password').focus(), 20);
}

async function enterApp() {
	state.auth.unlocked = true;
	qs('#auth-screen').hidden = true;
	qs('#app-shell').hidden = false;
	vsmmReminderStartupCheck = Symbol();
	void refreshVsmmReminders();
	switchTab(activeTab);
	await Promise.all([
		loadVsmmTree(),
		loadVsshTree(),
		loadDbProfiles().then(() => loadDbSqlFiles()),
		loadSettingsInfo()
	]);
	const reminderUid = new URLSearchParams(location.search).get('reminder');
	if (reminderUid) {
		const url = new URL(location.href);
		url.searchParams.delete('reminder');
		history.replaceState(history.state, '', url);
		void openRemindedVsmmNote(reminderUid);
	}
	void syncLocalWslSessionsIntoTree();
	await restoreVsshSessionState();
}

async function bootAuth() {
	const status = await api('/api/auth/status');
	state.auth.info = status;
	qs('#auth-blob-info').textContent = `포트 ${status.port} · Blob: ${status.blobDir}`;
	const portLabel = qs('#statusbar-port');
	if (portLabel) portLabel.textContent = `Port ${status.port}`;
	if (status.unlocked) {
		await enterApp();
	} else {
		showAuthScreen(status.initialized);
	}
}

// ── Tab Switching ─────────────────────────────────────────────────────────
const TAB_TITLES = { vsmm: 'VSMM', vssh: 'VSsh', dbconn: '데이터베이스', settings: '설정' };

function syncLayoutControls() {
	const sidebarOpen = state.layout.sidebarVisible && activeTab !== 'settings';
	const hasPanel = activeTab === 'vssh' || activeTab === 'dbconn';
	const panelOpen = activeTab === 'vssh'
		? state.vssh.sftpVisible
		: (activeTab === 'dbconn' ? state.dbconn.resultsVisible : false);

	qs('#app-shell').classList.toggle('sidebar-hidden', !state.layout.sidebarVisible);
	qsa('[data-layout-toggle="sidebar"]').forEach(btn => {
		btn.disabled = activeTab === 'settings';
		btn.innerHTML = sidebarOpen ? SVG_ICONS.layoutSidebarOpen : SVG_ICONS.layoutSidebarClosed;
		btn.title = sidebarOpen ? '기본 사이드바 숨기기 (Ctrl+B)' : '기본 사이드바 표시 (Ctrl+B)';
	});
	qsa('[data-layout-toggle="panel"]').forEach(btn => {
		btn.disabled = !hasPanel;
		btn.innerHTML = (hasPanel && panelOpen) ? SVG_ICONS.layoutPanelOpen : SVG_ICONS.layoutPanelClosed;
		btn.title = !hasPanel
			? '현재 탭에는 하단 패널이 없습니다'
			: (panelOpen ? '하단 패널 숨기기 (Ctrl+J)' : '하단 패널 표시 (Ctrl+J)');
	});
}

function toggleSidebar() {
	if (activeTab === 'settings') return;
	if (window.innerWidth <= 768) {
		toggleDrawer();
		return;
	}
	state.layout.sidebarVisible = !state.layout.sidebarVisible;
	syncLayoutControls();
	fitActiveSshTerminal();
}

function toggleBottomPanel() {
	if (activeTab === 'vssh') {
		if (!state.vssh.tabs.length) {
			toast('먼저 SSH 세션에 연결하세요.');
			return;
		}
		setSftpPanelVisible(!state.vssh.sftpVisible);
	} else if (activeTab === 'dbconn') {
		setDbResultsVisible(!state.dbconn.resultsVisible);
	}
}

function switchTab(tab) {
	activeTab = tab;
	try { sessionStorage.setItem('htools.activeTab', tab); } catch { /* ignore */ }
	closeDrawer();
	qsa('[data-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.tab === tab));
	qsa('.module-view').forEach(view => view.classList.toggle('active', view.id === `view-${tab}`));
	qs('#mobile-title').textContent = TAB_TITLES[tab] || 'Htools';
	document.body.classList.toggle('tab-dbconn', tab === 'dbconn');
	const dbStatusControls = qs('#statusbar-db-controls');
	if (dbStatusControls) dbStatusControls.hidden = tab !== 'dbconn';
	if (tab !== 'dbconn') {
		closeSqlAutocomplete();
		closeStatusbarPickerMenu();
	}
	qs('#btn-drawer-toggle').style.visibility = tab === 'settings' ? 'hidden' : 'visible';
	syncLayoutControls();
	if (tab === 'vssh') {
		fitActiveSshTerminal();
	}
	if (tab === 'settings') {
		void loadSettingsInfo();
	}
}

// ═══════════════════════════════════════════════════════════════════════════
// VSMM MODULE (Exact vs Hoon VSMM + Template Converter Page + Fixed Focus Check)
// ═══════════════════════════════════════════════════════════════════════════
function indexVsmmTree(items) {
	for (const item of items) {
		state.vsmm.noteById.set(item.id, item);
		if (item.children?.length) indexVsmmTree(item.children);
	}
}

async function loadVsmmTree() {
	const { by, direction } = state.vsmm.sort;
	const data = await api(`/api/vsmm/tree?by=${encodeURIComponent(by)}&direction=${encodeURIComponent(direction)}`);
	state.vsmm.notes = data.notes || [];
	state.vsmm.favorites = data.favorites || [];
	state.vsmm.noteById.clear();
	indexVsmmTree(state.vsmm.notes);
	if (state.vsmm.inlineEdit) {
		qsa('#vsmm-tree .tree-row, #vsmm-favorites .tree-row').forEach(el => {
			el.classList.toggle('active', el.dataset.id === state.vsmm.selectedId);
		});
	} else {
		renderVsmmTree();
	}
}

function vsmmReminderActions(owner, persistNote) {
	const uid = owner.note.uid;
	let pendingSave = Promise.resolve();
	let reading;
	return {
		async read(reminderId) {
			await pendingSave;
			reading ??= api('/api/vsmm/reminders').finally(() => { reading = undefined; });
			const { reminders, completedReminders = [] } = await reading;
			const matches = ([noteUid, , id = 'legacy']) => noteUid === uid && id === reminderId;
			return (reminders.find(matches) ?? completedReminders.find(matches))?.[1] ?? null;
		},
		save(reminderId, dueAt) {
			const save = pendingSave.then(async () => {
				if (dueAt !== null) {
					await owner.savingPromise;
					if (owner.bn && owner.bn.getSerializedContent() !== owner.note.content) await persistNote();
				}
				await api('/api/vsmm/reminders', { method: 'PUT', body: { uid, reminderId, dueAt } });
				vsmmReminderChannel?.postMessage('updated');
				void refreshVsmmReminders();
			});
			pendingSave = save.catch(() => undefined);
			return save;
		},
		reportError(error) {
			toast(error.message);
		},
		allowBrowserNotifications: !isEmbeddedInVshoon && 'Notification' in window && 'serviceWorker' in navigator
	};
}

async function refreshVsmmReminders() {
	if (!state.auth.unlocked) return;
	if (refreshingVsmmReminders) {
		refreshVsmmRemindersAgain = true;
		return;
	}
	clearTimeout(vsmmReminderTimer);
	refreshingVsmmReminders = true;
	const startupCheck = vsmmReminderStartupCheck;
	let delay;
	try {
		const { nextNotificationAt: next, serverTime } = await api('/api/vsmm/reminders');
		if (next !== null && next <= serverTime && state.auth.unlocked) {
			const { notifications } = await api('/api/vsmm/reminders/due', { method: 'POST', body: {} });
			for (const reminder of notifications) {
				void showVsmmReminder(reminder, startupCheck !== undefined);
			}
			delay = 0;
		} else if (next !== null) {
			delay = Math.min(next - serverTime, 2_147_483_647);
		}
		if (vsmmReminderStartupCheck === startupCheck) vsmmReminderStartupCheck = undefined;
	} catch {
		delay = 30_000;
	} finally {
		refreshingVsmmReminders = false;
		if (refreshVsmmRemindersAgain) delay = 0;
		refreshVsmmRemindersAgain = false;
		if (state.auth.unlocked && delay !== undefined) {
			vsmmReminderTimer = setTimeout(refreshVsmmReminders, delay);
		}
	}
}

async function openRemindedVsmmNote(uid) {
	if (!state.auth.unlocked) return;
	try {
		await loadVsmmTree();
		const note = [...state.vsmm.noteById.values()].find(item => item.uid === uid);
		if (!note) {
			toast('알림에 연결된 메모를 찾을 수 없습니다.');
			return;
		}
		switchTab('vsmm');
		await openVsmmNote(note.id);
	} catch (error) {
		toast(error.message);
	}
}

async function showVsmmReminder({ uid, name, reminderId, dueAt, text }, preferBrowserNotification) {
	if (!state.auth.unlocked) return;
	const due = new Date(dueAt);
	const pad = value => String(value).padStart(2, '0');
	const dueLabel = `${due.getFullYear()}.${pad(due.getMonth() + 1)}.${pad(due.getDate())} ${pad(due.getHours())}:${pad(due.getMinutes())}`;
	if ((preferBrowserNotification || document.hidden) && !isEmbeddedInVshoon && window.Notification?.permission === 'granted') {
		try {
			const registration = await navigator.serviceWorker?.getRegistration();
			if (!state.auth.unlocked) return;
			if (registration?.active) {
				await registration.showNotification(`${name} · ${dueLabel}`, {
					body: text, icon: '/icons/icon-192.png', tag: `vsmm-reminder-${uid}-${reminderId}`, data: { uid, reminderId },
					actions: [{ action: 'snooze', title: '1시간 뒤 다시 알림' }]
				});
				return;
			}
		} catch { /* Use the in-app notification when browser delivery fails. */ }
	}
	const card = document.createElement('div');
	card.className = 'vsmm-reminder-card';
	card.innerHTML = `
		<div class="vsmm-reminder-heading"><span class="vsmm-reminder-name"></span><time class="vsmm-reminder-due"></time></div>
		<div class="vsmm-reminder-text"></div>
		<div class="btn-row">
			<button type="button" class="btn small">1시간 뒤 다시 알림</button>
			<button type="button" class="btn small primary">메모 열기</button>
			<button type="button" class="btn small">닫기</button>
		</div>`;
	qs('.vsmm-reminder-name', card).textContent = name;
	qs('.vsmm-reminder-due', card).textContent = dueLabel;
	const textElement = qs('.vsmm-reminder-text', card);
	textElement.textContent = text;
	textElement.hidden = !text;
	const [snooze, open, dismiss] = qsa('button', card);
	snooze.addEventListener('click', async () => {
		snooze.disabled = true;
		try {
			await api('/api/vsmm/reminders/snooze', { method: 'POST', body: { uid, reminderId } });
			card.remove();
			vsmmReminderChannel?.postMessage('updated');
			void refreshVsmmReminders();
		} catch (error) {
			snooze.disabled = false;
			toast(error.message);
		}
	});
	open.addEventListener('click', () => {
		card.remove();
		void openRemindedVsmmNote(uid);
	});
	dismiss.addEventListener('click', () => card.remove());
	qs('#vsmm-reminder-notifications').prepend(card);
}

function defaultTimestampName(format = 'markdown') {
	const now = new Date();
	const pad = n => String(n).padStart(2, '0');
	const ext = format === 'text' ? '.txt' : '.md';
	return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}${ext}`;
}

function beginVsmmInline(action, id = '', format = 'markdown') {
	if (action === 'rename') {
		const item = state.vsmm.noteById.get(id);
		if (!item) return;
		state.vsmm.inlineEdit = { action: 'rename', id, name: item.name, originalName: item.name, format: item.format, originalFormat: item.format, createdAt: Date.now() };
	} else if (action === 'newChildNote') {
		if (!state.vsmm.noteById.has(id)) {
			beginVsmmInline('newNote', '', format);
			return;
		}
		state.vsmm.expanded.add(id);
		state.vsmm.inlineEdit = { action: 'newChildNote', id, name: defaultTimestampName(format), originalName: '', format, originalFormat: format, createdAt: Date.now() };
	} else {
		state.vsmm.inlineEdit = { action: 'newNote', id: '', name: defaultTimestampName(format), originalName: '', format, originalFormat: format, createdAt: Date.now() };
	}
	renderVsmmTree();
	const focusInlineInput = selectAll => {
		const input = qs('.tree-inline-form input');
		if (!input) return;
		input.scrollIntoView({ block: 'nearest' });
		input.focus();
		if (selectAll) {
			const dot = input.value.lastIndexOf('.');
			if (dot > 0 && action !== 'rename') input.setSelectionRange(0, dot);
			else input.select();
		}
	};
	focusInlineInput(true);
	requestAnimationFrame(() => {
		const input = qs('.tree-inline-form input');
		if (input && document.activeElement !== input) {
			focusInlineInput(true);
		}
	});
}

async function flushActiveVsmmBeforeRename(targetId) {
	const floatWin = state.vsmm.floatingWindows.find(w => w.note.id === targetId);
	if (floatWin) {
		clearTimeout(floatWin.autoSaveTimer);
		floatWin.autoSaveTimer = null;
		if (floatWin.savingPromise) {
			await floatWin.savingPromise.catch(() => undefined);
		}
		if (floatWin.dirty) {
			await saveVsmmFloatingWindow(floatWin, true);
		}
	}
	const tab = getVsmmTabByNoteId(targetId);
	if (tab) {
		clearTimeout(tab.autoSaveTimer);
		tab.autoSaveTimer = null;
		if (tab.savingPromise) {
			await tab.savingPromise.catch(() => undefined);
		}
		if (tab.dirty) {
			await saveVsmmTab(tab, true);
		}
	}
}

function buildVsmmInlineRow(edit, depth) {
	const form = document.createElement('form');
	form.className = 'tree-inline-form';
	form.style.paddingLeft = `${depth * 14 + 14}px`;

	const input = document.createElement('input');
	input.type = 'text';
	input.value = edit.name;
	input.autocomplete = 'off';

	const toggle = document.createElement('button');
	toggle.type = 'button';
	toggle.className = 'vsmm-quick-format-btn';
	const syncToggle = () => { toggle.textContent = edit.format === 'text' ? 'TXT' : 'MD'; };
	syncToggle();
	toggle.addEventListener('mousedown', e => e.preventDefault());
	toggle.addEventListener('click', () => {
		edit.format = edit.format === 'text' ? 'markdown' : 'text';
		if (edit.action !== 'rename' || /\.(?:md|txt|vsmm)$/i.test(input.value)) {
			const stem = input.value.replace(/(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i, '');
			input.value = `${stem}${edit.format === 'text' ? '.txt' : '.md'}`;
			edit.name = input.value;
		}
		syncToggle();
		input.focus();
	});

	let submitted = false;
	let isComposing = false;
	const blurReadyAt = (edit.createdAt || Date.now()) + 220;

	const cancel = () => {
		if (submitted || state.vsmm.inlineEdit !== edit) return;
		submitted = true;
		state.vsmm.inlineEdit = null;
		renderVsmmTree();
	};

	const commit = async () => {
		if (submitted || state.vsmm.inlineEdit !== edit) return;
		submitted = true;
		const val = input.value.trim();
		const inferredFormat = val.toLowerCase().endsWith('.txt') ? 'text' : (val.toLowerCase().endsWith('.md') || val.toLowerCase().endsWith('.vsmm') ? 'markdown' : edit.format);
		state.vsmm.inlineEdit = null;
		if (!val || (edit.action === 'rename' && val === edit.originalName && inferredFormat === edit.originalFormat)) {
			renderVsmmTree();
			return;
		}
		try {
			if (edit.action === 'rename') {
				await flushActiveVsmmBeforeRename(edit.id);
				const res = await api('/api/vsmm/notes/rename', { method: 'POST', body: { id: edit.id, newName: val, format: inferredFormat } });
				await loadVsmmTree();
				await syncVsmmTabAfterRename(edit.id, res.id);
				await syncVsmmFloatingWindowAfterRename(edit.id, res.id);
			} else {
				const parentId = edit.action === 'newChildNote' ? edit.id : null;
				const created = await api('/api/vsmm/notes', { method: 'POST', body: { name: val, parentId, format: inferredFormat } });
				if (parentId) state.vsmm.expanded.add(parentId);
				await loadVsmmTree();
				await openVsmmNote(created.id);
			}
		} catch (err) {
			toast(err.message);
			renderVsmmTree();
		}
	};

	input.addEventListener('input', () => {
		edit.name = input.value;
	});
	input.addEventListener('compositionstart', () => { isComposing = true; });
	input.addEventListener('compositionend', () => { isComposing = false; });
	input.addEventListener('keydown', e => {
		e.stopPropagation();
		if (isComposing || e.isComposing || e.keyCode === 229) return;
		if (e.key === 'Escape') {
			e.preventDefault();
			cancel();
		} else if (e.key === 'Enter') {
			e.preventDefault();
			void commit();
		}
	});
	input.addEventListener('blur', e => {
		if (submitted || state.vsmm.inlineEdit !== edit) return;
		if (!input.isConnected) return;
		if (e.relatedTarget && form.contains(e.relatedTarget)) return;
		if (Date.now() < blurReadyAt) {
			requestAnimationFrame(() => {
				if (!submitted && state.vsmm.inlineEdit === edit && input.isConnected) {
					input.focus();
				}
			});
			return;
		}
		void commit();
	});
	form.addEventListener('submit', e => {
		e.preventDefault();
		if (isComposing) return;
		void commit();
	});
	form.append(input, toggle);
	return form;
}

function filterVsmmItems(items, q) {
	if (!q) return items;
	const lower = q.toLowerCase();
	const out = [];
	for (const item of items) {
		const children = filterVsmmItems(item.children || [], q);
		if (item.name.toLowerCase().includes(lower) || children.length > 0) {
			out.push({ ...item, children, hasChildren: children.length > 0 });
		}
	}
	return out;
}

function renderVsmmTree() {
	const favHost = qs('#vsmm-favorites');
	const treeHost = qs('#vsmm-tree');
	favHost.replaceChildren();
	treeHost.replaceChildren();

	const q = state.vsmm.search.trim();
	const favs = q ? state.vsmm.favorites.filter(f => f.name.toLowerCase().includes(q.toLowerCase())) : state.vsmm.favorites;
	if (!favs.length) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '메모 우클릭으로 즐겨찾기에 고정하세요.';
		favHost.append(p);
	} else {
		for (const fav of favs) {
			favHost.append(createVsmmRow({ ...fav, pinned: true, hasChildren: false }, 0, true));
		}
	}

	const filtered = filterVsmmItems(state.vsmm.notes, q);
	const edit = state.vsmm.inlineEdit;

	const renderItems = (items, depth) => {
		for (const item of items) {
			if (edit?.action === 'rename' && edit.id === item.id) {
				treeHost.append(buildVsmmInlineRow(edit, depth));
			} else {
				treeHost.append(createVsmmRow(item, depth, false));
			}
			const open = !!q || state.vsmm.expanded.has(item.id) || (edit?.action === 'newChildNote' && edit.id === item.id);
			if (open && item.children?.length) {
				renderItems(item.children, depth + 1);
			}
			if (edit?.action === 'newChildNote' && edit.id === item.id) {
				treeHost.append(buildVsmmInlineRow(edit, depth + 1));
			}
		}
	};

	renderItems(filtered, 0);
	if (edit?.action === 'newNote') {
		treeHost.append(buildVsmmInlineRow(edit, 0));
	}
	if (!filtered.length && !edit) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = q ? '일치하는 메모가 없습니다.' : '아직 메모가 없습니다. 새 노트를 눌러 시작하세요.';
		treeHost.append(p);
	}
}

function createVsmmRow(item, depth, isFavSection) {
	const row = document.createElement('div');
	row.className = 'tree-row';
	if (state.vsmm.activeNote?.id === item.id || state.vsmm.selectedId === item.id) row.classList.add('active');
	if (state.vsmm.clipboard?.mode === 'cut' && state.vsmm.clipboard.ids.includes(item.id)) row.classList.add('cut');
	row.style.paddingLeft = `${depth * 14 + 6}px`;
	row.dataset.id = item.id;
	row.draggable = true;

	if (!isFavSection) {
		const caret = document.createElement('span');
		caret.className = 'tree-icon';
		caret.style.width = '14px';
		caret.innerHTML = item.hasChildren
			? (state.vsmm.expanded.has(item.id) ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed)
			: '';
		if (item.hasChildren) {
			caret.addEventListener('click', e => {
				e.stopPropagation();
				if (state.vsmm.expanded.has(item.id)) state.vsmm.expanded.delete(item.id);
				else state.vsmm.expanded.add(item.id);
				renderVsmmTree();
			});
		}
		row.append(caret);
	}

	const docIcon = document.createElement('span');
	docIcon.className = 'tree-icon';
	docIcon.innerHTML = item.format === 'text' ? SVG_ICONS.textNote : SVG_ICONS.note;

	const name = document.createElement('span');
	name.className = 'tree-name';
	name.textContent = item.name;

	row.append(docIcon, name);
	if (item.format === 'text') {
		const b = document.createElement('span');
		b.className = 'format-badge';
		b.textContent = 'TXT';
		row.append(b);
	}

	const actions = document.createElement('span');
	actions.className = 'row-inline-actions';

	const starBtn = document.createElement('button');
	starBtn.type = 'button';
	starBtn.className = 'tree-action-btn' + (item.pinned ? ' pinned' : '');
	starBtn.innerHTML = item.pinned ? SVG_ICONS.starFilled : SVG_ICONS.star;
	starBtn.title = item.pinned ? '즐겨찾기 해제' : '즐겨찾기에 고정';
	starBtn.addEventListener('click', e => {
		e.stopPropagation();
		void toggleVsmmFavorite(item.id, !item.pinned);
	});

	const more = document.createElement('button');
	more.type = 'button';
	more.className = 'tree-action-btn';
	more.innerHTML = SVG_ICONS.more;
	more.title = '더보기';
	more.addEventListener('click', e => {
		e.stopPropagation();
		const r = more.getBoundingClientRect();
		openVsmmItemMenu(item, r.left, r.bottom + 4, isFavSection);
	});

	actions.append(starBtn, more);
	row.append(actions);

	row.addEventListener('click', e => {
		state.vsmm.selectedId = item.id;
		clearTimeout(state.vsmm.rowClickTimer);
		if (e.detail >= 2) return;
		const openWin = state.vsmm.floatingWindows.find(w => w.note.id === item.id);
		if (openWin) {
			closeDrawer();
			restoreVsmmFloatingWindow(openWin);
			renderVsmmTree();
			return;
		}
		state.vsmm.rowClickTimer = setTimeout(() => {
			state.vsmm.rowClickTimer = null;
			closeDrawer();
			void openVsmmNote(item.id);
		}, 180);
	});
	row.addEventListener('dblclick', e => {
		e.stopPropagation();
		clearTimeout(state.vsmm.rowClickTimer);
		state.vsmm.rowClickTimer = null;
		state.vsmm.selectedId = item.id;
		closeDrawer();
		void openVsmmFloatingWindow(item.id);
	});
	row.addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		state.vsmm.selectedId = item.id;
		renderVsmmTree();
		openVsmmItemMenu(item, e.clientX, e.clientY, isFavSection);
	});

	// Drag & drop reparenting
	if (!isFavSection) {
		row.addEventListener('dragstart', e => {
			state.vsmm.draggingId = item.id;
			e.dataTransfer?.setData('text/plain', item.id);
		});
		row.addEventListener('dragover', e => {
			if (state.vsmm.draggingId && state.vsmm.draggingId !== item.id) {
				e.preventDefault();
				row.classList.add('drop-target');
			}
		});
		row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
		row.addEventListener('drop', async e => {
			row.classList.remove('drop-target');
			if (!state.vsmm.draggingId || state.vsmm.draggingId === item.id) return;
			e.preventDefault();
			e.stopPropagation();
			const srcId = state.vsmm.draggingId;
			state.vsmm.draggingId = null;
			try {
				await api('/api/vsmm/notes/move', { method: 'POST', body: { ids: [srcId], targetParent: item.id } });
				state.vsmm.expanded.add(item.id);
				await loadVsmmTree();
			} catch (err) {
				toast(err.message);
			}
		});
	} else {
		wireVsmmFavoriteDrag(row, item.id);
	}
	return row;
}

/** Lets a favorite row be dragged above or below another favorite. */
function wireVsmmFavoriteDrag(row, id) {
	const clearMarker = () => row.classList.remove('drop-before', 'drop-after');
	const isAfter = e => {
		const rect = row.getBoundingClientRect();
		return e.clientY > rect.top + rect.height / 2;
	};
	row.addEventListener('dragstart', e => {
		state.vsmm.draggingFavoriteId = id;
		e.dataTransfer.effectAllowed = 'move';
		e.dataTransfer.setData('application/x-htools-vsmm-favorite', id);
	});
	row.addEventListener('dragend', () => { state.vsmm.draggingFavoriteId = null; });
	row.addEventListener('dragover', e => {
		if (!state.vsmm.draggingFavoriteId || state.vsmm.draggingFavoriteId === id) return;
		e.preventDefault();
		e.dataTransfer.dropEffect = 'move';
		const after = isAfter(e);
		row.classList.toggle('drop-before', !after);
		row.classList.toggle('drop-after', after);
	});
	row.addEventListener('dragleave', clearMarker);
	row.addEventListener('drop', e => {
		clearMarker();
		const draggedId = state.vsmm.draggingFavoriteId;
		state.vsmm.draggingFavoriteId = null;
		if (!draggedId || draggedId === id) return;
		e.preventDefault();
		e.stopPropagation();
		const ids = state.vsmm.favorites.map(favorite => favorite.id).filter(favoriteId => favoriteId !== draggedId);
		void moveVsmmFavorite(draggedId, isAfter(e) ? ids[ids.indexOf(id) + 1] ?? null : id);
	});
}

async function moveVsmmFavorite(id, beforeId) {
	try {
		await api('/api/vsmm/notes/favorite/move', { method: 'POST', body: { id, beforeId } });
		await loadVsmmTree();
	} catch (error) {
		toast(error.message);
	}
}

function openVsmmItemMenu(item, x, y, isFavSection = false) {
	const favoriteIds = isFavSection ? state.vsmm.favorites.map(favorite => favorite.id) : [];
	const favoriteIndex = favoriteIds.indexOf(item.id);
	const items = [
		{ label: '창모드로 열기', onClick: () => void openVsmmFloatingWindow(item.id) },
		{ label: '오른쪽 분단으로 열기', onClick: () => void openVsmmNoteInSplit(item.id, 'right') },
		{ label: '새로 읽어오기', onClick: () => void reloadVsmmNote(item.id) },
		'divider',
		{ label: '하위 메모 추가', onClick: () => beginVsmmInline('newChildNote', item.id, 'markdown') },
		{ label: '하위 텍스트 메모 추가 (.txt)', onClick: () => beginVsmmInline('newChildNote', item.id, 'text') },
		{ label: item.pinned ? '즐겨찾기 해제' : '즐겨찾기에 고정', onClick: () => void toggleVsmmFavorite(item.id, !item.pinned) },
		...(favoriteIndex > 0 ? [{ label: '즐겨찾기 위로 이동', onClick: () => void moveVsmmFavorite(item.id, favoriteIds[favoriteIndex - 1]) }] : []),
		...(favoriteIndex >= 0 && favoriteIndex < favoriteIds.length - 1 ? [{ label: '즐겨찾기 아래로 이동', onClick: () => void moveVsmmFavorite(item.id, favoriteIds[favoriteIndex + 2] ?? null) }] : []),
		{ label: '이름 바꾸기', shortcut: 'F2', onClick: () => beginVsmmInline('rename', item.id) },
		{
			label: item.format === 'text' ? 'Markdown 노트(.md)로 변환' : '텍스트 노트(.txt)로 변환',
			onClick: () => void convertVsmmFormat(item)
		},
		'divider',
		{ label: '복제', shortcut: 'Ctrl+D', onClick: () => void duplicateVsmmNotes([item.id]) },
		{ label: '복사', shortcut: 'Ctrl+C', onClick: () => { state.vsmm.clipboard = { mode: 'copy', ids: [item.id] }; renderVsmmTree(); } },
		{ label: '잘라내기', shortcut: 'Ctrl+X', onClick: () => { state.vsmm.clipboard = { mode: 'cut', ids: [item.id] }; renderVsmmTree(); } }
	];
	if (state.vsmm.clipboard?.ids?.length) {
		items.push({ label: '붙여넣기', shortcut: 'Ctrl+V', onClick: () => void pasteVsmmNotes(item.id) });
	}
	items.push(
		'divider',
		{ label: '노트 링크 복사', onClick: () => { navigator.clipboard?.writeText(`[${item.name}](#vsmm-note/${item.uid})`); toast('노트 하이퍼링크를 복사했습니다.'); } },
		{ label: item.format === 'text' ? '텍스트 복사' : 'Markdown으로 복사', onClick: () => void copyVsmmContent(item.id) },
		'divider',
		{ label: '메모 삭제', shortcut: 'Del', danger: true, onClick: () => void deleteVsmmNote(item) }
	);
	showContextMenu(x, y, items);
}

function openVsmmRootMenu(x, y) {
	const items = [
		{ label: '새 노트', onClick: () => beginVsmmInline('newNote', '', 'markdown') },
		{ label: '새 텍스트 노트', onClick: () => beginVsmmInline('newNote', '', 'text') },
		'divider',
		{ label: '서버에서 전체 새로 읽어오기', onClick: () => void reloadVsmmNote(state.vsmm.activeNote?.id) },
		{ label: '템플릿 변환', onClick: openConverterPage }
	];
	if (state.vsmm.clipboard?.ids?.length) {
		items.push('divider', { label: '최상위로 붙여넣기', onClick: () => void pasteVsmmNotes(null) });
	}
	showContextMenu(x, y, items);
}

async function duplicateVsmmNotes(ids, targetParent) {
	try {
		await api('/api/vsmm/notes/duplicate', { method: 'POST', body: { ids, targetParent } });
		await loadVsmmTree();
	} catch (err) {
		toast(err.message);
	}
}

async function pasteVsmmNotes(targetParent) {
	const clip = state.vsmm.clipboard;
	if (!clip?.ids?.length) return;
	try {
		if (clip.mode === 'copy') {
			await duplicateVsmmNotes(clip.ids, targetParent);
		} else {
			await api('/api/vsmm/notes/move', { method: 'POST', body: { ids: clip.ids, targetParent } });
			state.vsmm.clipboard = null;
			await loadVsmmTree();
		}
	} catch (err) {
		toast(err.message);
	}
}

async function copyVsmmContent(id) {
	const note = await api(`/api/vsmm/note?id=${encodeURIComponent(id)}`);
	await navigator.clipboard?.writeText(note.format === 'text' ? note.content : note.markdown);
	toast(note.format === 'text' ? '텍스트를 복사했습니다.' : 'Markdown을 복사했습니다.');
}

function showVsmmNoteStage() {
	state.vsmm.converterOpen = false;
	qs('#vsmm-converter-stage').hidden = true;
	qs('#vsmm-note-stage').hidden = false;
}

function openNoteLinkPickerModal(targetBn = null) {
	const notes = Array.from(state.vsmm.noteById.values());
	if (!notes.length) {
		toast('연결할 메모가 없습니다.');
		return;
	}
	const bnTarget = targetBn || getActiveVsmmTab()?.bn || null;
	openModal('노트 링크 삽입', (body, close) => {
		body.innerHTML = `
			<div class="stack-gap">
				<input id="m-link-search" type="search" placeholder="연결할 메모 검색…" autocomplete="off">
				<div id="m-link-list" class="tree-list" style="max-height:280px;overflow-y:auto"></div>
			</div>`;
		const input = qs('#m-link-search', body);
		const list = qs('#m-link-list', body);
		const render = () => {
			const q = input.value.trim().toLowerCase();
			list.replaceChildren();
			for (const item of notes) {
				if (q && !item.name.toLowerCase().includes(q)) continue;
				const row = document.createElement('div');
				row.className = 'tree-row';
				row.innerHTML = `<span class="tree-icon">${item.format === 'text' ? SVG_ICONS.textNote : SVG_ICONS.note}</span><span class="tree-name"></span>`;
				qs('.tree-name', row).textContent = item.name;
				row.addEventListener('click', () => {
					close();
					bnTarget?.insertLink(`#vsmm-note/${item.uid}`, item.name);
				});
				list.append(row);
			}
		};
		input.addEventListener('input', render);
		render();
		setTimeout(() => input.focus(), 10);
	});
}

// ── VSMM Multi-Tab & Split-Pane Workbench (identical UX to VSsh) ─────────
function getVsmmTabById(tabId) {
	return state.vsmm.tabs.find(t => t.tabId === tabId) || null;
}

function getVsmmTabByNoteId(noteId) {
	return state.vsmm.tabs.find(t => t.note.id === noteId) || null;
}

function getActiveVsmmTab() {
	return getVsmmTabById(state.vsmm.activeTabId) || state.vsmm.tabs[0] || null;
}

function syncVsmmActiveNoteRef() {
	const tab = getActiveVsmmTab();
	state.vsmm.activeNote = tab ? tab.note : null;
	if (!state.vsmm.inlineEdit) {
		renderVsmmTree();
	} else {
		qsa('#vsmm-tree .tree-row, #vsmm-favorites .tree-row').forEach(el => {
			el.classList.toggle('active', el.dataset.id === (state.vsmm.activeNote?.id || state.vsmm.selectedId));
		});
	}
}

function setVsmmTabDirty(tab, dirty) {
	if (!tab) return;
	tab.dirty = Boolean(dirty);
	if (tab.dirtyDotEl) tab.dirtyDotEl.hidden = !tab.dirty;
	if (tab.saveBtnEl) tab.saveBtnEl.classList.toggle('dirty', tab.dirty);
}

function createVsmmTabEditor(note) {
	const stageEl = document.createElement('div');
	stageEl.className = 'vsmm-pane-stage';

	const tab = {
		tabId: `vsmm-tab-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		note,
		dirty: false,
		closed: false,
		autoSaveTimer: null,
		savingPromise: null,
		bn: null,
		textarea: null,
		stageEl,
		dirtyDotEl: null,
		saveBtnEl: null
	};

	const scheduleAutoSave = () => {
		setVsmmTabDirty(tab, true);
		clearTimeout(tab.autoSaveTimer);
		tab.autoSaveTimer = setTimeout(() => { void saveVsmmTab(tab, true); }, 600);
	};

	if (note.format === 'text' || !window.HtoolsBlockNote?.mount) {
		const ta = document.createElement('textarea');
		ta.className = 'code-textarea';
		ta.spellcheck = false;
		ta.placeholder = '여기에 내용을 작성하세요…';
		ta.value = note.format === 'text' ? note.content : (note.markdown ?? note.content);
		ta.addEventListener('input', scheduleAutoSave);
		ta.addEventListener('keydown', e => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
				e.preventDefault();
				void saveVsmmTab(tab, false);
			}
		});
		stageEl.append(ta);
		tab.textarea = ta;
	} else {
		const bnHost = document.createElement('div');
		bnHost.className = 'vsmm-blocknote-host';
		stageEl.append(bnHost);
		tab.bn = window.HtoolsBlockNote.mount(bnHost, {
			reminder: vsmmReminderActions(tab, () => saveVsmmTab(tab, true)),
			onChange() {
				if (tab.closed) return;
				scheduleAutoSave();
			},
			onSave() {
				void saveVsmmTab(tab, false);
			},
			onPickNoteLink() {
				openNoteLinkPickerModal(tab.bn);
			},
			onOpenNoteLink(uid) {
				for (const item of state.vsmm.noteById.values()) {
					if (item.uid === uid) {
						void openVsmmNote(item.id);
						return;
					}
				}
				toast('연결된 메모를 찾을 수 없습니다.');
			},
			...vsmmImages,
			onOpenExternal(url) {
				window.open(url, '_blank', 'noopener,noreferrer');
			},
			onFocusRename() {
				beginVsmmInline('rename', tab.note.id);
			}
		}, isLightThemeActive());
		tab.bn.loadNote({
			id: note.id,
			name: note.name,
			extension: note.extension || '.vsmm',
			content: note.content
		});
	}
	return tab;
}

async function saveVsmmTab(tab, silent = false) {
	if (!tab || tab.closed) return;
	clearTimeout(tab.autoSaveTimer);
	tab.autoSaveTimer = null;
	const note = tab.note;
	if (!note) return;

	let payload;
	let savedRawContent = note.content;
	if (note.format === 'text') {
		savedRawContent = tab.textarea ? tab.textarea.value : note.content;
		payload = { id: note.id, content: savedRawContent, force: true };
	} else if (tab.bn) {
		savedRawContent = tab.bn.getSerializedContent();
		payload = { id: note.id, content: savedRawContent, force: true };
	} else {
		const md = tab.textarea ? tab.textarea.value : (note.markdown ?? note.content);
		payload = { id: note.id, markdown: md, force: true };
	}

	const task = api('/api/vsmm/note', { method: 'PUT', body: payload }).then(saved => {
		if (tab.closed) return;
		tab.note = { ...tab.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent };
		setVsmmTabDirty(tab, false);
		state.vsmm.ignoredRevs.delete(note.id);
		if (state.vsmm.activeTabId === tab.tabId) state.vsmm.activeNote = tab.note;
		syncVsmmFloatingWindowAfterExternalSave(note.id, saved.rev, saved.mtimeMs, savedRawContent);
		if (!silent) toast('서버 Blob에 저장했습니다.');
	});
	tab.savingPromise = task;
	try {
		await task;
	} finally {
		if (tab.savingPromise === task) tab.savingPromise = null;
	}
}

async function saveCurrentVsmmNote(silent = false) {
	const tab = getActiveVsmmTab();
	if (tab) await saveVsmmTab(tab, silent);
}

async function closeVsmmTab(tabId, { skipSave = false } = {}) {
	const tab = getVsmmTabById(tabId);
	if (!tab || tab.closed) return;
	clearTimeout(tab.autoSaveTimer);
	tab.autoSaveTimer = null;
	if (!skipSave) {
		if (tab.savingPromise) await tab.savingPromise.catch(() => undefined);
		if (tab.dirty) await saveVsmmTab(tab, true).catch(() => undefined);
	}
	tab.closed = true;
	try { tab.bn?.destroy(); } catch { /* ignore */ }
	tab.bn = null;
	tab.stageEl?.remove();
	state.vsmm.tabs = state.vsmm.tabs.filter(t => t.tabId !== tabId);
	const res = removeTabFromLayout(state.vsmm.layout, tabId);
	state.vsmm.layout = res.root;
	state.vsmm.activePaneId = res.nextActivePaneId;
	state.vsmm.activeTabId = res.nextActiveTabId;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

function closeAllVsmmTabs() {
	for (const tab of [...state.vsmm.tabs]) {
		void closeVsmmTab(tab.tabId, { skipSave: true });
	}
}

function setActiveVsmmTab(tabId, paneId = null) {
	const pane = (paneId && findPaneById(state.vsmm.layout, paneId)) || findPaneContainingTab(state.vsmm.layout, tabId);
	if (!pane) return;
	pane.activeTabId = tabId;
	state.vsmm.activePaneId = pane.id;
	state.vsmm.activeTabId = tabId;
	const tab = getVsmmTabById(tabId);
	if (tab) state.vsmm.selectedId = tab.note.id;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

function splitVsmmTab(tabId, position = 'right') {
	const pane = findPaneContainingTab(state.vsmm.layout, tabId);
	if (!pane) return;
	if (pane.tabIds.length <= 1) {
		toast('같은 영역에 2개 이상의 메모 탭이 있어야 분할할 수 있습니다.');
		return;
	}
	const res = splitPaneWithTab(state.vsmm.layout, tabId, pane.id, position);
	if (!res.changed) return;
	state.vsmm.layout = res.root;
	state.vsmm.activePaneId = res.paneId;
	state.vsmm.activeTabId = tabId;
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

function openVsmmTabContextMenu(tab, pane, x, y) {
	const canSplit = pane.tabIds.length > 1;
	const otherTabs = pane.tabIds.filter(id => id !== tab.tabId);
	const items = [
		{ label: '창모드로 분리', onClick: () => void openVsmmFloatingWindow(tab.note.id) },
		'divider',
		{ label: '오른쪽으로 분할', disabled: !canSplit, onClick: () => splitVsmmTab(tab.tabId, 'right') },
		{ label: '아래로 분할', disabled: !canSplit, onClick: () => splitVsmmTab(tab.tabId, 'bottom') },
		'divider',
		{ label: '저장', shortcut: 'Ctrl+S', onClick: () => void saveVsmmTab(tab, false) },
		{ label: '새로 읽어오기', onClick: () => void reloadVsmmNote(tab.note.id) },
		'divider',
		{ label: '닫기', onClick: () => void closeVsmmTab(tab.tabId) },
		{ label: '다른 탭 모두 닫기', disabled: !otherTabs.length, onClick: () => { for (const id of otherTabs) void closeVsmmTab(id); } }
	];
	showContextMenu(x, y, items);
}

function clearVsmmDragVisuals() {
	qs('#vsmm-panes-root')?.classList.remove('tab-dragging');
	qsa('#vsmm-panes-root .term-tab.dragging, #vsmm-panes-root .term-tab.drop-before, #vsmm-panes-root .term-tab.drop-after').forEach(el => {
		el.classList.remove('dragging', 'drop-before', 'drop-after');
	});
	qsa('#vsmm-panes-root .tab-strip.drop-end').forEach(el => el.classList.remove('drop-end'));
	qsa('#vsmm-panes-root .vssh-drop-preview').forEach(el => el.remove());
}

function buildVsmmLayoutDom(node, topRightPaneId, layoutControlsEl) {
	if (!node) return document.createElement('div');
	if (node.type === 'split') {
		const container = document.createElement('div');
		container.className = `vssh-split-container ${node.direction}`;

		const firstSlot = document.createElement('div');
		firstSlot.className = 'vssh-split-slot';
		firstSlot.style.flex = `${node.sizes[0]} 1 0`;
		firstSlot.append(buildVsmmLayoutDom(node.children[0], topRightPaneId, layoutControlsEl));

		const splitter = document.createElement('div');
		splitter.className = node.direction === 'horizontal' ? 'pane-splitter-v' : 'pane-splitter-h';
		splitter.title = '드래그해 분할 영역 크기 조절 (더블클릭 50:50 초기화)';
		let pointerId = null;
		let startPos = 0;
		let startFirst = node.sizes[0];
		splitter.addEventListener('pointerdown', e => {
			if (e.button !== 0) return;
			e.preventDefault();
			pointerId = e.pointerId;
			startPos = node.direction === 'horizontal' ? e.clientX : e.clientY;
			startFirst = node.sizes[0];
			splitter.classList.add('dragging');
			splitter.setPointerCapture(pointerId);
		});
		splitter.addEventListener('pointermove', e => {
			if (pointerId !== e.pointerId) return;
			const rect = container.getBoundingClientRect();
			const total = Math.max(1, node.direction === 'horizontal' ? rect.width : rect.height);
			const deltaPct = (((node.direction === 'horizontal' ? e.clientX : e.clientY) - startPos) / total) * 100;
			const nextFirst = Math.max(15, Math.min(85, startFirst + deltaPct));
			node.sizes = [nextFirst, 100 - nextFirst];
			firstSlot.style.flex = `${node.sizes[0]} 1 0`;
			secondSlot.style.flex = `${node.sizes[1]} 1 0`;
		});
		const endSplitDrag = e => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			splitter.classList.remove('dragging');
			if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
		};
		splitter.addEventListener('pointerup', endSplitDrag);
		splitter.addEventListener('pointercancel', endSplitDrag);
		splitter.addEventListener('dblclick', () => {
			node.sizes = [50, 50];
			firstSlot.style.flex = '50 1 0';
			secondSlot.style.flex = '50 1 0';
		});

		const secondSlot = document.createElement('div');
		secondSlot.className = 'vssh-split-slot';
		secondSlot.style.flex = `${node.sizes[1]} 1 0`;
		secondSlot.append(buildVsmmLayoutDom(node.children[1], topRightPaneId, layoutControlsEl));

		container.append(firstSlot, splitter, secondSlot);
		return container;
	}

	// Leaf pane
	const pane = node;
	const activeTab = getVsmmTabById(pane.activeTabId) || getVsmmTabById(pane.tabIds[0]);
	if (activeTab) pane.activeTabId = activeTab.tabId;

	const paneEl = document.createElement('div');
	paneEl.className = 'vssh-pane' + (pane.id === state.vsmm.activePaneId ? ' focused' : '');
	paneEl.dataset.paneId = pane.id;
	paneEl.addEventListener('mousedown', () => {
		if (state.vsmm.activePaneId !== pane.id && pane.activeTabId) {
			setActiveVsmmTab(pane.activeTabId, pane.id);
		}
	});

	const tabsBar = document.createElement('div');
	tabsBar.className = 'vssh-pane-tabs-bar';

	const strip = document.createElement('div');
	strip.className = 'tab-strip';
	strip.addEventListener('dragover', e => {
		if (!state.vsmm.draggingTabId) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		if (!(e.target instanceof Element && e.target.closest('.term-tab'))) {
			qsa('.term-tab.drop-before, .term-tab.drop-after', strip).forEach(t => t.classList.remove('drop-before', 'drop-after'));
			strip.classList.add('drop-end');
		}
	});
	strip.addEventListener('dragleave', e => {
		if (e.target === strip) strip.classList.remove('drop-end');
	});
	strip.addEventListener('drop', e => {
		const draggedId = state.vsmm.draggingTabId || e.dataTransfer?.getData('text/x-htools-vsmm-tab');
		if (!draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		const res = reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, pane.tabIds.length);
		state.vsmm.draggingTabId = null;
		clearVsmmDragVisuals();
		if (res.changed) {
			state.vsmm.layout = res.root;
			state.vsmm.activePaneId = res.paneId;
			state.vsmm.activeTabId = draggedId;
			renderVsmmWorkspace();
			syncVsmmActiveNoteRef();
		}
	});

	for (let i = 0; i < pane.tabIds.length; i++) {
		const tab = getVsmmTabById(pane.tabIds[i]);
		if (!tab) continue;
		const isTabActive = pane.activeTabId === tab.tabId;
		const el = document.createElement('div');
		el.className = 'term-tab' + (isTabActive ? ' active' : '');
		el.draggable = true;
		el.dataset.tabId = tab.tabId;
		el.title = `${tab.note.name} — 드래그로 이동·분할 / 더블클릭으로 창모드 분리`;

		const badge = document.createElement('span');
		badge.className = 'format-badge';
		badge.textContent = tab.note.format === 'text' ? 'TXT' : 'MD';

		const titleSpan = document.createElement('span');
		titleSpan.textContent = tab.note.name;

		const dirtyDot = document.createElement('span');
		dirtyDot.className = 'tab-dirty';
		dirtyDot.textContent = '●';
		dirtyDot.hidden = !tab.dirty;
		tab.dirtyDotEl = dirtyDot;

		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'close-x';
		closeBtn.title = '닫기';
		closeBtn.textContent = '×';
		closeBtn.addEventListener('click', e => {
			e.stopPropagation();
			void closeVsmmTab(tab.tabId);
		});

		el.append(badge, titleSpan, dirtyDot, closeBtn);
		el.addEventListener('click', e => {
			if (e.detail >= 2) return;
			setActiveVsmmTab(tab.tabId, pane.id);
		});
		el.addEventListener('dblclick', e => {
			e.stopPropagation();
			void openVsmmFloatingWindow(tab.note.id);
		});
		el.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			openVsmmTabContextMenu(tab, pane, e.clientX, e.clientY);
		});
		el.addEventListener('dragstart', e => {
			state.vsmm.draggingTabId = tab.tabId;
			el.classList.add('dragging');
			qs('#vsmm-panes-root')?.classList.add('tab-dragging');
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/x-htools-vsmm-tab', tab.tabId);
				e.dataTransfer.setData('text/plain', tab.note.name);
			}
		});
		el.addEventListener('dragend', () => {
			state.vsmm.draggingTabId = null;
			clearVsmmDragVisuals();
		});
		el.addEventListener('dragover', e => {
			if (!state.vsmm.draggingTabId || state.vsmm.draggingTabId === tab.tabId) return;
			e.preventDefault();
			e.stopPropagation();
			strip.classList.remove('drop-end');
			const r = el.getBoundingClientRect();
			const before = (e.clientX - r.left) < r.width / 2;
			el.classList.toggle('drop-before', before);
			el.classList.toggle('drop-after', !before);
		});
		el.addEventListener('dragleave', () => el.classList.remove('drop-before', 'drop-after'));
		el.addEventListener('drop', e => {
			const draggedId = state.vsmm.draggingTabId || e.dataTransfer?.getData('text/x-htools-vsmm-tab');
			if (!draggedId || draggedId === tab.tabId) return;
			e.preventDefault();
			e.stopPropagation();
			const r = el.getBoundingClientRect();
			const before = (e.clientX - r.left) < r.width / 2;
			const targetIndex = before ? i : i + 1;
			const res = reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, targetIndex);
			state.vsmm.draggingTabId = null;
			clearVsmmDragVisuals();
			if (res.changed) {
				state.vsmm.layout = res.root;
				state.vsmm.activePaneId = res.paneId;
				state.vsmm.activeTabId = draggedId;
				renderVsmmWorkspace();
				syncVsmmActiveNoteRef();
			}
		});
		strip.append(el);
	}

	const actions = document.createElement('div');
	actions.className = 'editor-tab-actions';
	if (activeTab) {
		if (activeTab.note.format !== 'text') {
			const linkBtn = document.createElement('button');
			linkBtn.type = 'button';
			linkBtn.className = 'icon-btn';
			linkBtn.title = '노트 링크 삽입 (Ctrl+Shift+L)';
			linkBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.75 9.25 9.25 6.75"/><path d="M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11"/><path d="M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5"/></svg>';
			linkBtn.addEventListener('click', () => openNoteLinkPickerModal(activeTab.bn));
			actions.append(linkBtn);
		}
		if (pane.tabIds.length > 1) {
			const splitBtn = document.createElement('button');
			splitBtn.type = 'button';
			splitBtn.className = 'icon-btn';
			splitBtn.title = '오른쪽으로 화면 분할';
			splitBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M8 2.5v11"/></svg>';
			splitBtn.addEventListener('click', () => splitVsmmTab(activeTab.tabId, 'right'));
			actions.append(splitBtn);
		}
		const popBtn = document.createElement('button');
		popBtn.type = 'button';
		popBtn.className = 'icon-btn';
		popBtn.title = '창모드로 분리 (메인 패널에서 분리)';
		popBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.75" width="12" height="10.5" rx="1.5"/><path d="M2 5.75h12"/><rect x="5.75" y="7.25" width="6.25" height="4" rx="0.75"/></svg>';
		popBtn.addEventListener('click', () => void openVsmmFloatingWindow(activeTab.note.id));
		actions.append(popBtn);

		const reloadBtn = document.createElement('button');
		reloadBtn.type = 'button';
		reloadBtn.className = 'icon-btn';
		reloadBtn.title = '새로 읽어오기';
		reloadBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.35-3.42"/><path d="M13 3.25v2.75h-2.75"/></svg>';
		reloadBtn.addEventListener('click', () => void reloadVsmmNote(activeTab.note.id));
		actions.append(reloadBtn);

		const saveBtn = document.createElement('button');
		saveBtn.type = 'button';
		saveBtn.className = 'icon-btn vsmm-save-icon' + (activeTab.dirty ? ' dirty' : '');
		saveBtn.title = '저장 (Ctrl+S)';
		saveBtn.innerHTML = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M3.25 2.5h7.8l2.45 2.45v7.8a.75.75 0 0 1-.75.75h-9.5a.75.75 0 0 1-.75-.75v-9.5a.75.75 0 0 1 .75-.75Z"/><path d="M5.25 2.5v3.25h5V2.5"/><path d="M5 13.5V9.25h6v4.25"/></svg>';
		saveBtn.addEventListener('click', () => void saveVsmmTab(activeTab, false));
		activeTab.saveBtnEl = saveBtn;
		actions.append(saveBtn);
	}
	if (pane.id === topRightPaneId && layoutControlsEl) {
		actions.append(layoutControlsEl);
	}
	tabsBar.append(strip, actions);

	const bodyEl = document.createElement('div');
	bodyEl.className = 'vssh-pane-body';
	if (activeTab?.stageEl) {
		bodyEl.append(activeTab.stageEl);
	}

	// Drag-and-drop split overlay (identical to VSsh)
	const dropLayer = document.createElement('div');
	dropLayer.className = 'vssh-drop-layer';
	let previewEl = null;
	let currentZone = null;
	const zoneLabels = { left: '왼쪽으로 분할', right: '오른쪽으로 분할', top: '위로 분할', bottom: '아래로 분할', center: '이 영역으로 이동' };
	dropLayer.addEventListener('dragover', e => {
		const draggedId = state.vsmm.draggingTabId;
		if (!draggedId) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const r = dropLayer.getBoundingClientRect();
		const relX = (e.clientX - r.left) / Math.max(1, r.width);
		const relY = (e.clientY - r.top) / Math.max(1, r.height);
		let zone = computeDropZone(relX, relY);
		const srcPane = findPaneContainingTab(state.vsmm.layout, draggedId);
		if (srcPane?.id === pane.id && srcPane.tabIds.length <= 1) zone = 'center';
		if (zone !== currentZone) {
			currentZone = zone;
			if (!previewEl) {
				previewEl = document.createElement('div');
				previewEl.className = 'vssh-drop-preview';
				dropLayer.append(previewEl);
			}
			previewEl.dataset.zone = zone;
			previewEl.textContent = zoneLabels[zone] || '';
		}
	});
	dropLayer.addEventListener('dragleave', e => {
		if (e.target === dropLayer) {
			currentZone = null;
			previewEl?.remove();
			previewEl = null;
		}
	});
	dropLayer.addEventListener('drop', e => {
		const draggedId = state.vsmm.draggingTabId || e.dataTransfer?.getData('text/x-htools-vsmm-tab');
		const zone = currentZone;
		currentZone = null;
		previewEl?.remove();
		previewEl = null;
		state.vsmm.draggingTabId = null;
		clearVsmmDragVisuals();
		if (!draggedId || !zone) return;
		e.preventDefault();
		e.stopPropagation();
		let res;
		if (zone === 'center') {
			res = reorderOrMoveTab(state.vsmm.layout, draggedId, pane.id, pane.tabIds.length);
		} else {
			res = splitPaneWithTab(state.vsmm.layout, draggedId, pane.id, zone);
		}
		if (res.changed) {
			state.vsmm.layout = res.root;
			state.vsmm.activePaneId = res.paneId;
			state.vsmm.activeTabId = draggedId;
			renderVsmmWorkspace();
			syncVsmmActiveNoteRef();
		}
	});
	bodyEl.append(dropLayer);

	paneEl.append(tabsBar, bodyEl);
	return paneEl;
}

function renderVsmmWorkspace() {
	const rootEl = qs('#vsmm-panes-root');
	const emptyEl = qs('#vsmm-empty');
	const emptyBar = qs('#vsmm-empty-tabs-bar');
	const layoutControlsEl = qs('#vsmm-layout-controls');
	if (!rootEl || !emptyEl || !emptyBar) return;

	if (!state.vsmm.tabs.length || !state.vsmm.layout) {
		rootEl.hidden = true;
		rootEl.replaceChildren();
		emptyEl.hidden = false;
		emptyBar.hidden = false;
		if (layoutControlsEl) {
			const actionsHost = qs('.editor-tab-actions', emptyBar);
			if (actionsHost && layoutControlsEl.parentElement !== actionsHost) actionsHost.append(layoutControlsEl);
		}
		return;
	}

	emptyEl.hidden = true;
	emptyBar.hidden = true;
	rootEl.hidden = false;
	const topRightPane = getTopRightPane(state.vsmm.layout);
	const dom = buildVsmmLayoutDom(state.vsmm.layout, topRightPane?.id ?? null, layoutControlsEl);
	rootEl.replaceChildren(dom);
}

async function openVsmmNote(id, { targetPaneId = null, splitPosition = null } = {}) {
	if (!id) return;
	const existingWin = state.vsmm.floatingWindows.find(w => w.note.id === id);
	if (existingWin) {
		restoreVsmmFloatingWindow(existingWin);
		return;
	}
	showVsmmNoteStage();
	const existingTab = getVsmmTabByNoteId(id);
	if (existingTab) {
		if (splitPosition) {
			splitVsmmTab(existingTab.tabId, splitPosition);
		} else {
			setActiveVsmmTab(existingTab.tabId);
		}
		return;
	}

	const note = await api(`/api/vsmm/note?id=${encodeURIComponent(id)}`);
	const tab = createVsmmTabEditor(note);
	state.vsmm.tabs.push(tab);
	const paneTarget = targetPaneId || state.vsmm.activePaneId;
	const added = addTabToPane(state.vsmm.layout, paneTarget, tab.tabId);
	state.vsmm.layout = added.root;
	state.vsmm.activePaneId = added.paneId;
	state.vsmm.activeTabId = tab.tabId;
	state.vsmm.selectedId = note.id;
	state.vsmm.ignoredRevs.delete(note.id);

	if (splitPosition) {
		const hostPane = findPaneContainingTab(state.vsmm.layout, tab.tabId);
		if (hostPane && hostPane.tabIds.length > 1) {
			const sp = splitPaneWithTab(state.vsmm.layout, tab.tabId, hostPane.id, splitPosition);
			if (sp.changed) {
				state.vsmm.layout = sp.root;
				state.vsmm.activePaneId = sp.paneId;
			}
		}
	}
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

async function openVsmmNoteInSplit(id, position = 'right') {
	// If currently floating, dock it into the requested split pane!
	const existingWin = state.vsmm.floatingWindows.find(w => w.note.id === id);
	if (existingWin) {
		await closeVsmmFloatingWindow(existingWin);
	}
	await openVsmmNote(id, { splitPosition: position });
}

function applyFreshNoteToTab(tab, fresh) {
	if (!tab || tab.closed) return;
	tab.note = fresh;
	setVsmmTabDirty(tab, false);
	if (fresh.format === 'text') {
		if (tab.textarea) tab.textarea.value = fresh.content;
	} else if (tab.bn) {
		tab.bn.loadNote({ id: fresh.id, name: fresh.name, extension: fresh.extension || '.vsmm', content: fresh.content });
	}
	renderVsmmWorkspace();
	syncVsmmActiveNoteRef();
}

async function syncVsmmTabAfterRename(oldId, newId) {
	const tab = getVsmmTabByNoteId(oldId);
	if (!tab) return;
	try {
		const fresh = await api(`/api/vsmm/note?id=${encodeURIComponent(newId)}`);
		const formatChanged = fresh.format !== tab.note.format;
		if (formatChanged) {
			const pane = findPaneContainingTab(state.vsmm.layout, tab.tabId);
			const paneId = pane?.id || null;
			await closeVsmmTab(tab.tabId, { skipSave: true });
			await openVsmmNote(fresh.id, { targetPaneId: paneId });
		} else {
			applyFreshNoteToTab(tab, fresh);
		}
	} catch { /* ignore */ }
}

async function reloadVsmmNote(id) {
	try {
		await loadVsmmTree();
		if (id) {
			const tab = getVsmmTabByNoteId(id);
			const floatWin = state.vsmm.floatingWindows.find(w => w.note.id === id);
			if (tab || floatWin) {
				const fresh = await api(`/api/vsmm/note?id=${encodeURIComponent(id)}`);
				if (tab) applyFreshNoteToTab(tab, fresh);
				if (floatWin) {
					floatWin.note = fresh;
					setVsmmFloatingDirty(floatWin, false);
					if (floatWin.titleEl) floatWin.titleEl.textContent = fresh.name;
					if (floatWin.badgeEl) floatWin.badgeEl.textContent = fresh.format === 'text' ? 'TXT' : 'MD';
					if (fresh.format === 'text') {
						if (floatWin.textarea) floatWin.textarea.value = fresh.content;
					} else if (floatWin.bn) {
						floatWin.bn.loadNote({ id: fresh.id, name: fresh.name, extension: fresh.extension || '.vsmm', content: fresh.content });
					}
					renderVsmmWindowDock();
				}
			}
		}
		toast('서버에서 최신 메모를 새로 읽어왔습니다.');
	} catch (err) {
		toast(err.message);
	}
}

/**
 * Focus-in external change check: ONLY prompts when server revision actually changed
 * since last load/save AND normalized content differs from the current editor content.
 */
async function checkVsmmExternalChangesOnFocus() {
	if (!state.auth.unlocked || activeTab !== 'vsmm' || state.vsmm.converterOpen || state.vsmm.inlineEdit) return;
	const tab = getActiveVsmmTab();
	if (!tab || state.vsmm.checkingExternal) return;
	if (!qs('#modal-backdrop').hidden) return;

	if (tab.savingPromise) {
		await tab.savingPromise.catch(() => undefined);
	}
	const currentTab = getActiveVsmmTab();
	if (!currentTab || currentTab.tabId !== tab.tabId) return;
	const currentActive = currentTab.note;

	state.vsmm.checkingExternal = true;
	try {
		const latest = await api(`/api/vsmm/note?id=${encodeURIComponent(currentActive.id)}`);
		if (latest.rev === currentActive.rev) return;
		const currentText = currentActive.format === 'text'
			? (currentTab.textarea?.value ?? '')
			: (currentTab.bn ? currentTab.bn.getSerializedContent() : (currentTab.textarea?.value ?? ''));
		const latestText = (currentActive.format === 'text' || currentTab.bn)
			? latest.content
			: latest.markdown;
		if (normalizeLines(latestText) === normalizeLines(currentText)) {
			currentTab.note = { ...currentActive, rev: latest.rev, mtimeMs: latest.mtimeMs };
			state.vsmm.activeNote = currentTab.note;
			return;
		}
		if (state.vsmm.ignoredRevs.get(currentActive.id) === latest.rev) return;
		const shouldReload = await openConfirmModal({
			title: '메모 변경 감지',
			message: `“${currentActive.name}” 메모의 저장된 데이터가 현재 내용과 다릅니다. 저장된 최신 내용으로 새로 읽어올까요?`,
			confirmLabel: '새로 읽어오기',
			cancelLabel: '현재 내용 유지'
		});
		if (shouldReload) {
			applyFreshNoteToTab(currentTab, latest);
			await loadVsmmTree();
			toast('저장된 최신 메모를 새로 읽어왔습니다.');
		} else {
			state.vsmm.ignoredRevs.set(currentActive.id, latest.rev);
		}
	} catch {
		// Ignore passive focus check network failures
	} finally {
		state.vsmm.checkingExternal = false;
	}
}

async function convertVsmmFormat(item) {
	const nextFormat = item.format === 'text' ? 'markdown' : 'text';
	try {
		await flushActiveVsmmBeforeRename(item.id);
		const renamed = await api('/api/vsmm/notes/rename', { method: 'POST', body: { id: item.id, format: nextFormat } });
		await loadVsmmTree();
		await syncVsmmTabAfterRename(item.id, renamed.id);
		await syncVsmmFloatingWindowAfterRename(item.id, renamed.id);
		toast(`${nextFormat === 'text' ? '텍스트(.txt)' : 'Markdown(.md)'} 형식으로 변환했습니다.`);
	} catch (err) {
		toast(err.message);
	}
}

async function toggleVsmmFavorite(id, pinned) {
	await api('/api/vsmm/notes/favorite', { method: 'POST', body: { ids: [id], pinned } });
	await loadVsmmTree();
}

async function deleteVsmmNote(item) {
	const ok = await openConfirmModal({
		title: '메모 삭제',
		message: `“${item.name}” 메모(하위 메모 포함)를 삭제할까요?`,
		confirmLabel: '삭제',
		danger: true
	});
	if (!ok) return;
	await api('/api/vsmm/notes/delete', { method: 'POST', body: { ids: [item.id], includeSubtree: true } });
	for (const win of [...state.vsmm.floatingWindows]) {
		if (win.note.id === item.id || win.note.id.startsWith(`${item.id}/`)) {
			void closeVsmmFloatingWindow(win, { skipSave: true });
		}
	}
	for (const tab of [...state.vsmm.tabs]) {
		if (tab.note.id === item.id || tab.note.id.startsWith(`${item.id}/`)) {
			void closeVsmmTab(tab.tabId, { skipSave: true });
		}
	}
	await loadVsmmTree();
	toast('메모를 삭제했습니다.');
}

// ── VSMM Windows-style MDI Memo Windows (bounded inside VSMM main panel) ─
const VSMM_WIN_ICON_MAX = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="3" y="3" width="10" height="10" rx="1"/></svg>';
const VSMM_WIN_ICON_RESTORE = '<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.35"><rect x="2.75" y="5" width="8.25" height="8.25" rx="1"/><path d="M5.25 5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H11"/></svg>';

function getVsmmWindowsLayer() {
	return qs('#vsmm-windows-layer');
}

function getVsmmWindowsStage() {
	return qs('#vsmm-windows-stage');
}

function getTopVisibleVsmmWindow() {
	let top = null;
	for (const w of state.vsmm.floatingWindows) {
		if (w.minimized || w.closed) continue;
		if (!top || w.zIndex > top.zIndex) top = w;
	}
	return top;
}

function renderVsmmWindowDock() {
	const dock = qs('#vsmm-window-dock');
	if (!dock) return;
	dock.replaceChildren();
	if (!state.vsmm.floatingWindows.length) return;

	const topWin = getTopVisibleVsmmWindow();
	const itemsWrap = document.createElement('div');
	itemsWrap.className = 'vsmm-dock-items';

	for (const win of state.vsmm.floatingWindows) {
		const isActive = !win.minimized && topWin === win;
		const item = document.createElement('div');
		item.className = 'vsmm-dock-item' + (win.minimized ? ' minimized' : '') + (isActive ? ' active' : '');
		item.title = win.minimized ? `${win.note.name} — 클릭하여 창 복원` : (isActive ? `${win.note.name} — 클릭하여 최소화` : `${win.note.name} — 클릭하여 맨 앞으로`);

		const badge = document.createElement('span');
		badge.className = 'format-badge';
		badge.textContent = win.note.format === 'text' ? 'TXT' : 'MD';

		const label = document.createElement('span');
		label.className = 'vsmm-dock-label';
		label.textContent = win.note.name;

		item.append(badge, label);
		if (win.dirty) {
			const dot = document.createElement('span');
			dot.className = 'vsmm-float-dirty';
			dot.textContent = '●';
			item.append(dot);
		}
		const closeX = document.createElement('button');
		closeX.type = 'button';
		closeX.className = 'vsmm-dock-close';
		closeX.title = '닫기';
		closeX.textContent = '×';
		closeX.addEventListener('click', e => {
			e.stopPropagation();
			void closeVsmmFloatingWindow(win);
		});
		item.append(closeX);

		item.addEventListener('click', () => {
			if (win.minimized) {
				restoreVsmmFloatingWindow(win);
			} else if (getTopVisibleVsmmWindow() === win) {
				minimizeVsmmFloatingWindow(win);
			} else {
				focusVsmmFloatingWindow(win);
			}
		});
		itemsWrap.append(item);
	}

	const utils = document.createElement('div');
	utils.className = 'vsmm-dock-utils';

	const cascadeBtn = document.createElement('button');
	cascadeBtn.type = 'button';
	cascadeBtn.className = 'icon-btn';
	cascadeBtn.title = '창 계단식 정렬';
	cascadeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2.5" width="7.5" height="6.5" rx="1"/><rect x="6.5" y="7" width="7.5" height="6.5" rx="1"/></svg>';
	cascadeBtn.addEventListener('click', () => arrangeVsmmFloatingWindows('cascade'));

	const tileBtn = document.createElement('button');
	tileBtn.type = 'button';
	tileBtn.className = 'icon-btn';
	tileBtn.title = '창 바둑판 정렬';
	tileBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="2" y="2.5" width="5.25" height="5" rx="0.8"/><rect x="8.75" y="2.5" width="5.25" height="5" rx="0.8"/><rect x="2" y="8.75" width="5.25" height="5" rx="0.8"/><rect x="8.75" y="8.75" width="5.25" height="5" rx="0.8"/></svg>';
	tileBtn.addEventListener('click', () => arrangeVsmmFloatingWindows('tile'));

	const minAllBtn = document.createElement('button');
	minAllBtn.type = 'button';
	minAllBtn.className = 'icon-btn';
	minAllBtn.title = '모든 창 최소화';
	minAllBtn.innerHTML = '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M3 11.5h10"/></svg>';
	minAllBtn.addEventListener('click', () => {
		for (const w of state.vsmm.floatingWindows) {
			w.minimized = true;
			w.el.classList.add('minimized');
			w.el.classList.remove('focused');
		}
		renderVsmmWindowDock();
	});

	utils.append(cascadeBtn, tileBtn, minAllBtn);
	dock.append(itemsWrap, utils);
}

function updateVsmmWindowsLayerVisibility() {
	const layer = getVsmmWindowsLayer();
	if (layer) layer.hidden = state.vsmm.floatingWindows.length === 0;
	renderVsmmWindowDock();
}

function focusVsmmFloatingWindow(win) {
	if (!win || win.closed) return;
	if (win.minimized) {
		win.minimized = false;
		win.el.classList.remove('minimized');
	}
	state.vsmm.windowZCounter += 1;
	win.zIndex = state.vsmm.windowZCounter;
	win.el.style.zIndex = String(win.zIndex);
	for (const w of state.vsmm.floatingWindows) {
		w.el.classList.toggle('focused', w === win);
	}
	renderVsmmWindowDock();
}

function minimizeVsmmFloatingWindow(win) {
	if (!win || win.closed) return;
	win.minimized = true;
	win.el.classList.add('minimized');
	win.el.classList.remove('focused');
	const nextTop = getTopVisibleVsmmWindow();
	if (nextTop) focusVsmmFloatingWindow(nextTop);
	else renderVsmmWindowDock();
}

function restoreVsmmFloatingWindow(win) {
	if (!win || win.closed) return;
	win.minimized = false;
	win.el.classList.remove('minimized');
	if (!win.maximized) applyVsmmFloatingRect(win);
	focusVsmmFloatingWindow(win);
}

function arrangeVsmmFloatingWindows(mode) {
	const stage = getVsmmWindowsStage();
	if (!stage || !state.vsmm.floatingWindows.length) return;
	const areaW = Math.max(320, stage.clientWidth || 720);
	const areaH = Math.max(240, stage.clientHeight || 480);
	const wins = state.vsmm.floatingWindows;
	if (mode === 'tile') {
		const cols = Math.ceil(Math.sqrt(wins.length));
		const rows = Math.ceil(wins.length / cols);
		const gap = 6;
		const cellW = Math.max(280, Math.floor((areaW - gap * (cols + 1)) / cols));
		const cellH = Math.max(200, Math.floor((areaH - gap * (rows + 1)) / rows));
		wins.forEach((w, i) => {
			const c = i % cols;
			const r = Math.floor(i / cols);
			w.minimized = false;
			w.maximized = false;
			w.el.classList.remove('minimized', 'maximized');
			syncVsmmWinMaxButton(w);
			w.rect = {
				left: gap + c * (cellW + gap),
				top: gap + r * (cellH + gap),
				width: cellW,
				height: cellH
			};
			applyVsmmFloatingRect(w);
		});
	} else {
		const wDef = Math.min(540, Math.max(300, Math.round(areaW * 0.62)));
		const hDef = Math.min(440, Math.max(240, Math.round(areaH * 0.72)));
		wins.forEach((w, i) => {
			w.minimized = false;
			w.maximized = false;
			w.el.classList.remove('minimized', 'maximized');
			syncVsmmWinMaxButton(w);
			const step = (i % 6) * 28;
			w.rect = { left: 16 + step, top: 14 + step, width: wDef, height: hDef };
			applyVsmmFloatingRect(w);
			focusVsmmFloatingWindow(w);
		});
	}
	renderVsmmWindowDock();
}

function syncVsmmWinMaxButton(win) {
	if (!win?.maxBtn) return;
	win.maxBtn.innerHTML = win.maximized ? VSMM_WIN_ICON_RESTORE : VSMM_WIN_ICON_MAX;
	win.maxBtn.title = win.maximized ? '이전 크기로 복원' : '최대화';
	win.maxBtn.setAttribute('aria-label', win.maximized ? '이전 크기로 복원' : '최대화');
}

function applyVsmmFloatingRect(win) {
	if (!win || win.maximized) return;
	const stage = getVsmmWindowsStage();
	if (!stage) return;
	const areaW = Math.max(300, stage.clientWidth || 640);
	const areaH = Math.max(220, stage.clientHeight || 440);
	const pad = 4;
	const minW = Math.min(280, Math.max(200, areaW - pad * 2));
	const minH = Math.min(200, Math.max(160, areaH - pad * 2));
	const maxW = Math.max(minW, areaW - pad * 2);
	const maxH = Math.max(minH, areaH - pad * 2);
	win.rect.width = Math.round(Math.min(Math.max(minW, win.rect.width), maxW));
	win.rect.height = Math.round(Math.min(Math.max(minH, win.rect.height), maxH));
	win.rect.left = Math.round(Math.min(Math.max(pad, win.rect.left), Math.max(pad, areaW - win.rect.width - pad)));
	win.rect.top = Math.round(Math.min(Math.max(pad, win.rect.top), Math.max(pad, areaH - win.rect.height - pad)));
	win.el.style.left = `${win.rect.left}px`;
	win.el.style.top = `${win.rect.top}px`;
	win.el.style.width = `${win.rect.width}px`;
	win.el.style.height = `${win.rect.height}px`;
}

function clampVsmmFloatingWindows() {
	for (const win of state.vsmm.floatingWindows) {
		if (!win.maximized && !win.minimized) applyVsmmFloatingRect(win);
	}
}

function setVsmmFloatingDirty(win, dirty) {
	win.dirty = Boolean(dirty);
	if (win.dirtyEl) win.dirtyEl.hidden = !dirty;
	if (win.saveBtn) win.saveBtn.classList.toggle('dirty', Boolean(dirty));
	renderVsmmWindowDock();
}

async function saveVsmmFloatingWindow(win, silent = false) {
	if (!win || win.closed) return;
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = null;
	const note = win.note;
	if (!note) return;

	let payload;
	let savedRawContent = note.content;
	if (note.format === 'text') {
		savedRawContent = win.textarea ? win.textarea.value : note.content;
		payload = { id: note.id, content: savedRawContent, force: true };
	} else if (win.bn) {
		savedRawContent = win.bn.getSerializedContent();
		payload = { id: note.id, content: savedRawContent, force: true };
	} else {
		const md = win.textarea ? win.textarea.value : (note.markdown ?? note.content);
		payload = { id: note.id, markdown: md, force: true };
	}

	const task = api('/api/vsmm/note', { method: 'PUT', body: payload }).then(saved => {
		if (win.closed) return;
		win.note = { ...win.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent };
		setVsmmFloatingDirty(win, false);
		const dockedTab = getVsmmTabByNoteId(note.id);
		if (dockedTab && !dockedTab.dirty) {
			applyFreshNoteToTab(dockedTab, { ...dockedTab.note, rev: saved.rev, mtimeMs: saved.mtimeMs, content: savedRawContent });
		}
		if (!silent) toast(`“${note.name}” 저장 완료`);
	});
	win.savingPromise = task;
	try {
		await task;
	} finally {
		if (win.savingPromise === task) win.savingPromise = null;
	}
}

function syncVsmmFloatingWindowAfterExternalSave(noteId, rev, mtimeMs, savedRawContent) {
	const win = state.vsmm.floatingWindows.find(w => w.note.id === noteId);
	if (!win || win.dirty) return;
	win.note = { ...win.note, rev, mtimeMs, content: savedRawContent };
	if (win.note.format === 'text') {
		if (win.textarea && win.textarea.value !== savedRawContent) win.textarea.value = savedRawContent;
	} else if (win.bn) {
		win.bn.loadNote({ id: win.note.id, name: win.note.name, extension: win.note.extension || '.vsmm', content: savedRawContent });
	}
}

async function syncVsmmFloatingWindowAfterRename(oldId, newId) {
	const win = state.vsmm.floatingWindows.find(w => w.note.id === oldId);
	if (!win) return;
	try {
		const fresh = await api(`/api/vsmm/note?id=${encodeURIComponent(newId)}`);
		const formatChanged = fresh.format !== win.note.format;
		win.note = fresh;
		if (win.titleEl) win.titleEl.textContent = fresh.name;
		if (win.badgeEl) win.badgeEl.textContent = fresh.format === 'text' ? 'TXT' : 'MD';
		setVsmmFloatingDirty(win, false);
		if (formatChanged) {
			const rect = { ...win.rect };
			const maximized = win.maximized;
			const minimized = win.minimized;
			await closeVsmmFloatingWindow(win, { skipSave: true });
			const reopened = await openVsmmFloatingWindow(fresh.id, { rect, maximized });
			if (reopened && minimized) minimizeVsmmFloatingWindow(reopened);
		} else if (fresh.format === 'text') {
			if (win.textarea) win.textarea.value = fresh.content;
		} else if (win.bn) {
			win.bn.loadNote({ id: fresh.id, name: fresh.name, extension: fresh.extension || '.vsmm', content: fresh.content });
		}
		renderVsmmWindowDock();
	} catch { /* ignore */ }
}

async function closeVsmmFloatingWindow(win, { skipSave = false } = {}) {
	if (!win || win.closed) return;
	clearTimeout(win.autoSaveTimer);
	win.autoSaveTimer = null;
	if (!skipSave) {
		if (win.savingPromise) {
			await win.savingPromise.catch(() => undefined);
		}
		if (win.dirty) {
			await saveVsmmFloatingWindow(win, true).catch(() => undefined);
		}
	}
	win.closed = true;
	try { win.bn?.destroy(); } catch { /* ignore */ }
	win.bn = null;
	win.el?.remove();
	state.vsmm.floatingWindows = state.vsmm.floatingWindows.filter(w => w !== win);
	const nextTop = getTopVisibleVsmmWindow();
	if (nextTop) focusVsmmFloatingWindow(nextTop);
	updateVsmmWindowsLayerVisibility();
}

function closeAllVsmmFloatingWindows() {
	for (const win of [...state.vsmm.floatingWindows]) {
		void closeVsmmFloatingWindow(win, { skipSave: true });
	}
}

async function openVsmmFloatingWindow(noteId, opts = {}) {
	if (!noteId) return;
	const dockedTab = getVsmmTabByNoteId(noteId);
	if (dockedTab) {
		await closeVsmmTab(dockedTab.tabId);
	}
	const existing = state.vsmm.floatingWindows.find(w => w.note.id === noteId);
	if (existing) {
		restoreVsmmFloatingWindow(existing);
		return existing;
	}
	const note = await api(`/api/vsmm/note?id=${encodeURIComponent(noteId)}`);
	const layer = getVsmmWindowsLayer();
	const stage = getVsmmWindowsStage();
	if (!layer || !stage) return null;

	if (activeTab !== 'vsmm') switchTab('vsmm');
	layer.hidden = false;

	const areaW = Math.max(320, stage.clientWidth || 720);
	const areaH = Math.max(240, stage.clientHeight || 480);
	const idx = state.vsmm.floatingWindows.length;
	const defaultW = Math.min(540, Math.max(300, Math.round(areaW * 0.62)));
	const defaultH = Math.min(440, Math.max(240, Math.round(areaH * 0.72)));
	const cascadeOffset = (idx % 6) * 26;
	const rect = opts.rect ? { ...opts.rect } : {
		left: Math.max(12, Math.min(24 + cascadeOffset, areaW - defaultW - 12)),
		top: Math.max(12, Math.min(20 + cascadeOffset, areaH - defaultH - 12)),
		width: defaultW,
		height: defaultH
	};

	const el = document.createElement('section');
	el.className = 'vsmm-float-win';
	el.setAttribute('role', 'dialog');
	el.setAttribute('aria-label', `${note.name} 메모 창`);
	el.innerHTML = `
		<div class="vsmm-float-header">
			<div class="vsmm-float-title-wrap">
				<span class="format-badge vsmm-float-badge">${note.format === 'text' ? 'TXT' : 'MD'}</span>
				<span class="vsmm-float-title"></span>
				<span class="vsmm-float-dirty" title="저장 안 됨" hidden>●</span>
			</div>
			<div class="vsmm-float-actions">
				<button type="button" class="icon-btn vsmm-fw-link" title="노트 링크 삽입" aria-label="노트 링크 삽입" ${note.format === 'text' ? 'hidden' : ''}>
					<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6.75 9.25 9.25 6.75"/><path d="M5.5 7.5 4 9a2.47 2.47 0 0 0 3.5 3.5L9 11"/><path d="M10.5 8.5 12 7a2.47 2.47 0 0 0-3.5-3.5L7 5"/></svg>
				</button>
				<button type="button" class="icon-btn vsmm-save-icon vsmm-fw-save" title="저장 (Ctrl+S)" aria-label="저장">
					<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><path d="M3.25 2.5h7.8l2.45 2.45v7.8a.75.75 0 0 1-.75.75h-9.5a.75.75 0 0 1-.75-.75v-9.5a.75.75 0 0 1 .75-.75Z"/><path d="M5.25 2.5v3.25h5V2.5"/><path d="M5 13.5V9.25h6v4.25"/></svg>
				</button>
				<button type="button" class="icon-btn vsmm-fw-dock" title="메인 편집기로 전환" aria-label="메인 편집기로 전환">
					<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2.5" width="12" height="11" rx="1.4"/><path d="M9.5 6.5 6 10m0 0h2.75M6 10V7.25"/></svg>
				</button>
			</div>
			<div class="vsmm-float-win-controls">
				<button type="button" class="vsmm-win-ctrl vsmm-fw-min" title="최소화" aria-label="최소화">
					<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M3.5 8.5h9"/></svg>
				</button>
				<button type="button" class="vsmm-win-ctrl vsmm-fw-max" title="최대화" aria-label="최대화">${VSMM_WIN_ICON_MAX}</button>
				<button type="button" class="vsmm-win-ctrl close vsmm-fw-close" title="닫기" aria-label="닫기">
					<svg viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>
				</button>
			</div>
		</div>
		<div class="vsmm-float-body"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-n" data-dir="n"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-s" data-dir="s"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-w" data-dir="w"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-e" data-dir="e"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-nw" data-dir="nw"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-ne" data-dir="ne"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-sw" data-dir="sw"></div>
		<div class="vsmm-float-resizer vsmm-float-resizer-se" data-dir="se"></div>`;

	const titleEl = qs('.vsmm-float-title', el);
	const badgeEl = qs('.vsmm-float-badge', el);
	const dirtyEl = qs('.vsmm-float-dirty', el);
	const saveBtn = qs('.vsmm-fw-save', el);
	const linkBtn = qs('.vsmm-fw-link', el);
	const dockBtn = qs('.vsmm-fw-dock', el);
	const minBtn = qs('.vsmm-fw-min', el);
	const maxBtn = qs('.vsmm-fw-max', el);
	const closeBtn = qs('.vsmm-fw-close', el);
	const headerEl = qs('.vsmm-float-header', el);
	const bodyEl = qs('.vsmm-float-body', el);
	titleEl.textContent = note.name;

	const win = {
		winId: `vsmm-win-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
		note,
		dirty: false,
		closed: false,
		minimized: false,
		autoSaveTimer: null,
		savingPromise: null,
		bn: null,
		textarea: null,
		el,
		titleEl,
		badgeEl,
		dirtyEl,
		saveBtn,
		maxBtn,
		rect,
		maximized: Boolean(opts.maximized),
		zIndex: 1
	};

	const scheduleFloatAutoSave = () => {
		setVsmmFloatingDirty(win, true);
		clearTimeout(win.autoSaveTimer);
		win.autoSaveTimer = setTimeout(() => { void saveVsmmFloatingWindow(win, true); }, 600);
	};

	if (note.format === 'text' || !window.HtoolsBlockNote?.mount) {
		const ta = document.createElement('textarea');
		ta.className = 'code-textarea vsmm-float-textarea';
		ta.spellcheck = false;
		ta.placeholder = '여기에 내용을 작성하세요…';
		ta.value = note.format === 'text' ? note.content : (note.markdown ?? note.content);
		ta.addEventListener('input', scheduleFloatAutoSave);
		ta.addEventListener('keydown', e => {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
				e.preventDefault();
				e.stopPropagation();
				void saveVsmmFloatingWindow(win, false);
			}
		});
		bodyEl.append(ta);
		win.textarea = ta;
	} else {
		const bnHost = document.createElement('div');
		bnHost.className = 'vsmm-blocknote-host';
		bodyEl.append(bnHost);
		win.bn = window.HtoolsBlockNote.mount(bnHost, {
			reminder: vsmmReminderActions(win, () => saveVsmmFloatingWindow(win, true)),
			onChange() {
				if (win.closed) return;
				scheduleFloatAutoSave();
			},
			onSave() {
				void saveVsmmFloatingWindow(win, false);
			},
			onPickNoteLink() {
				openNoteLinkPickerModal(win.bn);
			},
			onOpenNoteLink(uid) {
				for (const item of state.vsmm.noteById.values()) {
					if (item.uid === uid) {
						void openVsmmFloatingWindow(item.id);
						return;
					}
				}
				toast('연결된 메모를 찾을 수 없습니다.');
			},
			...vsmmImages,
			onOpenExternal(url) {
				window.open(url, '_blank', 'noopener,noreferrer');
			},
			onFocusRename() {
				beginVsmmInline('rename', win.note.id);
			}
		}, isLightThemeActive());
		win.bn.loadNote({
			id: note.id,
			name: note.name,
			extension: note.extension || '.vsmm',
			content: note.content
		});
	}

	el.addEventListener('pointerdown', () => focusVsmmFloatingWindow(win));

	linkBtn.addEventListener('click', e => {
		e.stopPropagation();
		if (win.bn) openNoteLinkPickerModal(win.bn);
	});
	saveBtn.addEventListener('click', e => {
		e.stopPropagation();
		void saveVsmmFloatingWindow(win, false);
	});
	dockBtn.addEventListener('click', async e => {
		e.stopPropagation();
		const targetId = win.note.id;
		await closeVsmmFloatingWindow(win);
		await openVsmmNote(targetId);
	});
	minBtn.addEventListener('click', e => {
		e.stopPropagation();
		minimizeVsmmFloatingWindow(win);
	});
	const toggleMax = () => {
		win.maximized = !win.maximized;
		el.classList.toggle('maximized', win.maximized);
		syncVsmmWinMaxButton(win);
		if (!win.maximized) applyVsmmFloatingRect(win);
	};
	maxBtn.addEventListener('click', e => { e.stopPropagation(); toggleMax(); });
	headerEl.addEventListener('dblclick', e => {
		if (e.target instanceof Element && e.target.closest('button')) return;
		toggleMax();
	});
	headerEl.addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: '메인 패널로 붙이기', onClick: async () => { const id = win.note.id; await closeVsmmFloatingWindow(win); await openVsmmNote(id); } },
			{ label: '오른쪽 분단으로 붙이기', onClick: () => void openVsmmNoteInSplit(win.note.id, 'right') },
			'divider',
			{ label: '최소화', onClick: () => minimizeVsmmFloatingWindow(win) },
			{ label: win.maximized ? '이전 크기로 복원' : '최대화', onClick: toggleMax },
			'divider',
			{ label: '닫기', onClick: () => void closeVsmmFloatingWindow(win) }
		]);
	});
	closeBtn.addEventListener('click', e => {
		e.stopPropagation();
		void closeVsmmFloatingWindow(win);
	});

	// Drag within main panel bounds (dragging a maximized window restores it under cursor like Windows)
	let dragState = null;
	headerEl.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		if (e.target instanceof Element && e.target.closest('button')) return;
		e.preventDefault();
		focusVsmmFloatingWindow(win);
		dragState = {
			pointerId: e.pointerId,
			startX: e.clientX,
			startY: e.clientY,
			origLeft: win.rect.left,
			origTop: win.rect.top,
			wasMaximized: win.maximized
		};
		headerEl.setPointerCapture(e.pointerId);
	});
	headerEl.addEventListener('pointermove', e => {
		if (!dragState || dragState.pointerId !== e.pointerId) return;
		const dx = e.clientX - dragState.startX;
		const dy = e.clientY - dragState.startY;
		if (dragState.wasMaximized) {
			if (Math.hypot(dx, dy) < 6) return;
			const stageRect = stage.getBoundingClientRect();
			win.maximized = false;
			el.classList.remove('maximized');
			syncVsmmWinMaxButton(win);
			win.rect.left = Math.round(e.clientX - stageRect.left - win.rect.width / 2);
			win.rect.top = Math.max(4, Math.round(e.clientY - stageRect.top - 16));
			dragState.origLeft = win.rect.left;
			dragState.origTop = win.rect.top;
			dragState.startX = e.clientX;
			dragState.startY = e.clientY;
			dragState.wasMaximized = false;
			applyVsmmFloatingRect(win);
			return;
		}
		win.rect.left = dragState.origLeft + dx;
		win.rect.top = dragState.origTop + dy;
		applyVsmmFloatingRect(win);
	});
	const endDrag = e => {
		if (!dragState || dragState.pointerId !== e.pointerId) return;
		if (headerEl.hasPointerCapture(e.pointerId)) headerEl.releasePointerCapture(e.pointerId);
		dragState = null;
	};
	headerEl.addEventListener('pointerup', endDrag);
	headerEl.addEventListener('pointercancel', endDrag);

	// 8-direction Windows-style resize within main panel bounds
	qsa('.vsmm-float-resizer', el).forEach(handle => {
		let resizeState = null;
		const dir = handle.dataset.dir;
		handle.addEventListener('pointerdown', e => {
			if (e.button !== 0 || win.maximized) return;
			e.preventDefault();
			e.stopPropagation();
			focusVsmmFloatingWindow(win);
			resizeState = {
				pointerId: e.pointerId,
				startX: e.clientX,
				startY: e.clientY,
				origLeft: win.rect.left,
				origTop: win.rect.top,
				origW: win.rect.width,
				origH: win.rect.height
			};
			handle.setPointerCapture(e.pointerId);
		});
		handle.addEventListener('pointermove', e => {
			if (!resizeState || resizeState.pointerId !== e.pointerId) return;
			const pad = 4;
			const areaW = Math.max(300, stage.clientWidth || 640);
			const areaH = Math.max(220, stage.clientHeight || 440);
			const dx = e.clientX - resizeState.startX;
			const dy = e.clientY - resizeState.startY;
			let { origLeft: left, origTop: top, origW: width, origH: height } = resizeState;

			if (dir.includes('e')) {
				const maxW = Math.max(280, areaW - left - pad);
				width = Math.min(maxW, Math.max(280, width + dx));
			}
			if (dir.includes('s')) {
				const maxH = Math.max(200, areaH - top - pad);
				height = Math.min(maxH, Math.max(200, height + dy));
			}
			if (dir.includes('w')) {
				const rightEdge = left + width;
				const nextLeft = Math.min(rightEdge - 280, Math.max(pad, left + dx));
				width = rightEdge - nextLeft;
				left = nextLeft;
			}
			if (dir.includes('n')) {
				const bottomEdge = top + height;
				const nextTop = Math.min(bottomEdge - 200, Math.max(pad, top + dy));
				height = bottomEdge - nextTop;
				top = nextTop;
			}
			win.rect = { left, top, width, height };
			applyVsmmFloatingRect(win);
		});
		const endResize = e => {
			if (!resizeState || resizeState.pointerId !== e.pointerId) return;
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
			resizeState = null;
		};
		handle.addEventListener('pointerup', endResize);
		handle.addEventListener('pointercancel', endResize);
	});

	state.vsmm.floatingWindows.push(win);
	stage.append(el);
	if (win.maximized) el.classList.add('maximized');
	else applyVsmmFloatingRect(win);
	syncVsmmWinMaxButton(win);
	focusVsmmFloatingWindow(win);
	updateVsmmWindowsLayerVisibility();
	return win;
}

// ── Dedicated Template Converter Page (100% identical to vs Hoon) ─────────
function openConverterPage() {
	closeDrawer();
	state.vsmm.converterOpen = true;
	qs('#vsmm-note-stage').hidden = true;
	qs('#vsmm-converter-stage').hidden = false;
	syncConverterUi();
	void runConverter();
}

function formatStats(text) {
	const lines = text ? text.split(/\r?\n/).length : 0;
	return `${lines} 줄 · ${text.length} 자`;
}

function syncConverterUi() {
	const c = state.vsmm.converter;
	const targets = TEMPLATE_TARGETS[c.source] || ['text'];
	if (!targets.includes(c.target)) c.target = targets[0];

	qs('#conv-source').value = c.source;
	const targetSel = qs('#conv-target');
	targetSel.replaceChildren();
	for (const fmt of targets) {
		const opt = document.createElement('option');
		opt.value = fmt;
		opt.textContent = FORMAT_LABELS[fmt];
		if (fmt === c.target) opt.selected = true;
		targetSel.append(opt);
	}

	qs('#conv-ascii-wrap').hidden = !(c.source === 'text' && c.target === 'unicode');
	qs('#conv-preserve-ascii').checked = c.preserveAscii;
	qs('#conv-source-label').textContent = FORMAT_LABELS[c.source];
	qs('#conv-target-label').textContent = FORMAT_LABELS[c.target];
	qs('#conv-input').placeholder = FORMAT_PLACEHOLDERS[c.source];

	const canPreview = c.target === 'html' || c.target === 'md';
	qs('#conv-view-seg').hidden = !canPreview;
	if (!canPreview) c.viewMode = 'code';
	qsa('[data-conv-view]').forEach(btn => btn.classList.toggle('active', btn.dataset.convView === c.viewMode));
	qs('#conv-output').hidden = c.viewMode === 'preview';
	qs('#conv-preview').hidden = c.viewMode !== 'preview';
}

async function runConverter() {
	const c = state.vsmm.converter;
	const input = qs('#conv-input').value;
	qs('#conv-source-stats').textContent = formatStats(input);
	try {
		const res = await api('/api/vsmm/convert', {
			method: 'POST',
			body: { input, source: c.source, target: c.target, preserveAscii: c.preserveAscii }
		});
		c.output = res.output || '';
		c.previewHtml = res.previewHtml || '';
		qs('#conv-output').value = c.output;
		qs('#conv-target-stats').textContent = formatStats(c.output);
		qs('#conv-preview').innerHTML = c.previewHtml || '<p class="muted">미리볼 내용이 아직 없습니다.</p>';
	} catch (err) {
		qs('#conv-output').value = err.message;
	}
}

// ═══════════════════════════════════════════════════════════════════════════
// VSsh MODULE (Encrypted sessions + Light/Dark xterm + Collapsible Bottom SFTP)
// ═══════════════════════════════════════════════════════════════════════════
let syncingWslSessions = false;
async function syncLocalWslSessionsIntoTree() {
	if (syncingWslSessions || !state.auth.unlocked || !state.localBridge.token) return;
	syncingWslSessions = true;
	try {
		const data = await bridgeApi('/api/wsl/distros');
		const targets = Array.isArray(data.targets) ? data.targets : [];
		if (!targets.length) return;
		const dismissed = new Set(loadLocalJson('htools.vssh.dismissedWslTargets', []));
		const existingTargets = new Set(
			state.vssh.sessions
				.filter(s => s.sessionType === 'wsl')
				.map(s => String(s.wslTarget || s.hostName || '').toLowerCase())
		);
		let added = 0;
		for (const t of targets) {
			const tid = String(t.id || '').trim();
			if (!tid || dismissed.has(tid) || existingTargets.has(tid.toLowerCase())) continue;
			await api('/api/vssh/sessions', {
				method: 'POST',
				body: {
					sessionType: 'wsl',
					wslTarget: tid,
					sessionName: t.name || `WSL: ${tid}`,
					parentId: null
				}
			});
			existingTargets.add(tid.toLowerCase());
			added++;
		}
		if (added > 0) {
			await loadVsshTree();
		}
	} catch {
		// Local bridge may not be running right now; ignore silently
	} finally {
		syncingWslSessions = false;
	}
}

async function loadVsshTree() {
	const data = await api('/api/vssh/tree');
	state.vssh.folders = data.folders || [];
	state.vssh.sessions = data.sessions || [];
	if (state.vssh.selectedFolderId && !state.vssh.folders.some(f => f.id === state.vssh.selectedFolderId)) {
		state.vssh.selectedFolderId = null;
	}
	renderVsshTree();
}

function isVsshFolderDescendant(folderId, targetFolderId) {
	if (!folderId || !targetFolderId) return false;
	let cur = state.vssh.folders.find(f => f.id === targetFolderId);
	const seen = new Set();
	while (cur) {
		if (cur.id === folderId) return true;
		if (seen.has(cur.id)) break;
		seen.add(cur.id);
		cur = cur.parentId ? state.vssh.folders.find(f => f.id === cur.parentId) : null;
	}
	return false;
}

async function moveVsshTreeItem(item, targetParentId) {
	if (!item || !item.id) return;
	const dest = targetParentId || null;
	if (dest && state.vssh.collapsedFolders.has(dest)) {
		state.vssh.collapsedFolders.delete(dest);
		localStorage.setItem('htools.vssh.collapsedFolders', JSON.stringify([...state.vssh.collapsedFolders]));
	}
	if (item.type === 'session') {
		const session = state.vssh.sessions.find(s => s.id === item.id);
		if (!session || (session.parentId || null) === dest) return;
		try {
			await api(`/api/vssh/sessions/${encodeURIComponent(item.id)}/move`, { method: 'POST', body: { parentId: dest } });
			await loadVsshTree();
			const destName = dest ? (state.vssh.folders.find(f => f.id === dest)?.name || '폴더') : '최상위';
			toast(`“${session.sessionName}” 세션을 ${destName}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
		return;
	}
	if (item.type === 'folder') {
		const folder = state.vssh.folders.find(f => f.id === item.id);
		if (!folder || (folder.parentId || null) === dest) return;
		if (dest === folder.id || isVsshFolderDescendant(folder.id, dest)) {
			toast('폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.');
			return;
		}
		try {
			await api(`/api/vssh/folders/${encodeURIComponent(item.id)}/move`, { method: 'POST', body: { parentId: dest } });
			await loadVsshTree();
			const destName = dest ? (state.vssh.folders.find(f => f.id === dest)?.name || '폴더') : '최상위';
			toast(`“${folder.name}” 폴더를 ${destName}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
	}
}

function renderVsshTree() {
	const host = qs('#vssh-tree');
	host.replaceChildren();
	const q = state.vssh.search.trim().toLowerCase();

	const clearDropHighlights = () => {
		qsa('#view-vssh .drop-target').forEach(el => el.classList.remove('drop-target'));
	};

	const countFolderItems = folderId => {
		let count = state.vssh.sessions.filter(s => (s.parentId || null) === folderId).length;
		for (const child of state.vssh.folders.filter(f => (f.parentId || null) === folderId)) {
			count += countFolderItems(child.id);
		}
		return count;
	};

	const renderFolder = (parentId, depth) => {
		const folders = state.vssh.folders.filter(f => (f.parentId || null) === parentId);
		const sessions = state.vssh.sessions.filter(s => (s.parentId || null) === parentId && (!q || s.sessionName.toLowerCase().includes(q) || s.hostName.toLowerCase().includes(q)));

		for (const folder of folders) {
			const collapsed = !q && state.vssh.collapsedFolders.has(folder.id);
			const row = document.createElement('div');
			row.className = 'tree-row' + (state.vssh.selectedFolderId === folder.id ? ' active' : '');
			row.draggable = true;
			row.dataset.vsshFolderId = folder.id;
			row.style.paddingLeft = `${depth * 14 + 6}px`;
			const itemCount = countFolderItems(folder.id);
			row.innerHTML = `<span class="tree-icon" style="width:12px">${collapsed ? SVG_ICONS.chevronClosed : SVG_ICONS.chevronOpen}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${itemCount || ''}</span><button type="button" class="tree-action-btn">${SVG_ICONS.more}</button>`;
			qs('.tree-name', row).textContent = folder.name;
			row.addEventListener('click', () => {
				state.vssh.selectedFolderId = folder.id;
				state.vssh.selectedSessionId = null;
				if (state.vssh.collapsedFolders.has(folder.id)) state.vssh.collapsedFolders.delete(folder.id);
				else state.vssh.collapsedFolders.add(folder.id);
				localStorage.setItem('htools.vssh.collapsedFolders', JSON.stringify([...state.vssh.collapsedFolders]));
				renderVsshTree();
			});
			row.addEventListener('dragstart', e => {
				state.vssh.draggingTreeItem = { type: 'folder', id: folder.id };
				row.classList.add('dragging');
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', `vssh-folder:${folder.id}`);
			});
			row.addEventListener('dragend', () => {
				state.vssh.draggingTreeItem = null;
				row.classList.remove('dragging');
				clearDropHighlights();
			});
			row.addEventListener('dragover', e => {
				const dragging = state.vssh.draggingTreeItem;
				if (!dragging) return;
				if (dragging.type === 'folder' && (dragging.id === folder.id || isVsshFolderDescendant(dragging.id, folder.id))) return;
				e.preventDefault();
				e.stopPropagation();
				e.dataTransfer.dropEffect = 'move';
				clearDropHighlights();
				row.classList.add('drop-target');
			});
			row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
			row.addEventListener('drop', e => {
				const dragging = state.vssh.draggingTreeItem;
				if (!dragging) return;
				e.preventDefault();
				e.stopPropagation();
				state.vssh.draggingTreeItem = null;
				clearDropHighlights();
				void moveVsshTreeItem(dragging, folder.id);
			});
			const openFolderMenu = (x, y) => {
				const items = [
					{ label: '새 세션 추가', onClick: () => openSshSessionModal(null, folder.id) },
					{ label: '새 폴더', onClick: () => void promptNewSshFolder(folder.id) },
					{ label: '폴더 이름 변경', onClick: () => void promptRenameSshFolder(folder) }
				];
				if (state.vssh.clipboard?.session) {
					items.push({ label: '세션 붙여넣기', onClick: () => void pasteSshSession(folder.id) });
				}
				items.push('divider', { label: '폴더 삭제', danger: true, onClick: () => void deleteSshFolder(folder) });
				showContextMenu(x, y, items);
			};
			qs('.tree-action-btn', row).addEventListener('click', e => {
				e.stopPropagation();
				const r = e.currentTarget.getBoundingClientRect();
				openFolderMenu(r.left, r.bottom + 4);
			});
			row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openFolderMenu(e.clientX, e.clientY); });
			host.append(row);
			if (!collapsed) {
				renderFolder(folder.id, depth + 1);
			}
		}

		for (const s of sessions) {
			const isWsl = s.sessionType === 'wsl';
			const row = document.createElement('div');
			row.className = 'tree-row' + (state.vssh.selectedSessionId === s.id ? ' active' : '');
			row.draggable = true;
			row.dataset.vsshSessionId = s.id;
			row.style.paddingLeft = `${depth * 14 + 8}px`;
			const badgeHtml = isWsl
				? '<span class="format-badge" title="내 PC 로컬 WSL 터미널">WSL</span>'
				: (s.useLocalBridge ? '<span class="format-badge" title="내 PC 로컬 브리지(127.0.0.1)에서 직접 연결">로컬</span>' : '');
			row.innerHTML = `<span class="tree-icon">${SVG_ICONS.terminal}</span><span class="tree-name"></span>${badgeHtml}<span class="tree-sub"></span><button type="button" class="tree-action-btn">${SVG_ICONS.more}</button>`;
			qs('.tree-name', row).textContent = s.sessionName;
			qs('.tree-sub', row).textContent = isWsl ? (s.wslTarget || 'WSL') : `${s.userName}@${s.hostName}`;
			row.addEventListener('dragstart', e => {
				state.vssh.draggingTreeItem = { type: 'session', id: s.id };
				row.classList.add('dragging');
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('text/plain', `vssh-session:${s.id}`);
			});
			row.addEventListener('dragend', () => {
				state.vssh.draggingTreeItem = null;
				row.classList.remove('dragging');
				clearDropHighlights();
			});
			// Single-click selects; double-click connects (matching vs Hoon VSsh)
			row.addEventListener('click', () => {
				state.vssh.selectedSessionId = s.id;
				state.vssh.selectedFolderId = null;
				renderVsshTree();
			});
			row.addEventListener('dblclick', () => {
				state.vssh.selectedSessionId = s.id;
				state.vssh.selectedFolderId = null;
				closeDrawer();
				connectSshSession(s);
			});
			const openSessionMenu = (x, y) => {
				state.vssh.selectedSessionId = s.id;
				renderVsshTree();
				showContextMenu(x, y, [
					{ label: '연결', onClick: () => { closeDrawer(); connectSshSession(s); } },
					{ label: '세션 편집', onClick: () => openSshSessionModal(s) },
					'divider',
					{ label: '세션 복사', onClick: () => { state.vssh.clipboard = { mode: 'copy', session: s }; toast('세션을 복사했습니다.'); } },
					{ label: '세션 잘라내기', onClick: () => { state.vssh.clipboard = { mode: 'cut', session: s }; toast('세션을 잘라냈습니다.'); } },
					'divider',
					{ label: '세션 삭제', danger: true, onClick: () => void deleteSshSession(s) }
				]);
			};
			qs('.tree-action-btn', row).addEventListener('click', e => {
				e.stopPropagation();
				const r = e.currentTarget.getBoundingClientRect();
				openSessionMenu(r.left, r.bottom + 4);
			});
			row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openSessionMenu(e.clientX, e.clientY); });
			host.append(row);
		}
	};

	renderFolder(null, 0);
	if (!host.children.length) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '등록된 SSH 세션이 없습니다.';
		host.append(p);
	}
}

async function promptNewSshFolder(parentId = null) {
	const name = await openPromptModal({ title: '새 폴더', label: '폴더 이름', placeholder: '운영 서버' });
	if (!name) return;
	await api('/api/vssh/folders', { method: 'POST', body: { name, parentId } });
	await loadVsshTree();
}

async function promptRenameSshFolder(folder) {
	const name = await openPromptModal({ title: '폴더 이름 변경', label: '새 폴더 이름', value: folder.name });
	if (!name || name === folder.name) return;
	await api(`/api/vssh/folders/${encodeURIComponent(folder.id)}`, { method: 'PUT', body: { name } });
	await loadVsshTree();
}

async function deleteSshFolder(folder) {
	const ok = await openConfirmModal({ title: '폴더 삭제', message: `“${folder.name}” 폴더와 하위 세션을 삭제할까요?`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	await api(`/api/vssh/folders/${encodeURIComponent(folder.id)}`, { method: 'DELETE' });
	await loadVsshTree();
}

async function deleteSshSession(s) {
	const ok = await openConfirmModal({ title: '세션 삭제', message: `“${s.sessionName}” 세션을 삭제할까요?`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	if (s.sessionType === 'wsl' && s.wslTarget) {
		const dismissed = new Set(loadLocalJson('htools.vssh.dismissedWslTargets', []));
		dismissed.add(s.wslTarget);
		localStorage.setItem('htools.vssh.dismissedWslTargets', JSON.stringify([...dismissed]));
	}
	await api(`/api/vssh/sessions/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
	await loadVsshTree();
}

async function pasteSshSession(parentId) {
	const clip = state.vssh.clipboard;
	if (!clip?.session) return;
	const s = clip.session;
	if (clip.mode === 'cut') {
		await api(`/api/vssh/sessions/${encodeURIComponent(s.id)}`, { method: 'PUT', body: { ...s, parentId } });
		state.vssh.clipboard = null;
	} else {
		await api('/api/vssh/sessions', { method: 'POST', body: { ...s, sessionName: `${s.sessionName} 복사본`, parentId } });
	}
	await loadVsshTree();
}

function openSshSessionModal(existing = null, defaultParentId = null) {
	const targetParentId = existing ? (existing.parentId ?? null) : (defaultParentId ?? null);
	const initialType = existing?.sessionType === 'wsl' ? 'wsl' : 'ssh';
	openModal(existing ? '세션 편집' : '새 세션 추가', (body, close) => {
		body.innerHTML = `
			<form class="stack-gap">
				<div class="field-row">
					<label class="field"><span>세션 이름</span><input name="sessionName" required value="${existing?.sessionName || ''}"></label>
					<label class="field"><span>연결 유형</span>
						<select name="sessionType">
							<option value="ssh" ${initialType === 'ssh' ? 'selected' : ''}>SSH 원격 서버</option>
							<option value="wsl" ${initialType === 'wsl' ? 'selected' : ''}>로컬 WSL</option>
						</select>
					</label>
				</div>
				<div class="stack-gap" data-session-type="wsl" hidden>
					<label class="field"><span>WSL 배포판 이름</span><input name="wslTarget" value="${existing?.wslTarget || ''}" placeholder="Ubuntu (또는 local)"></label>
				</div>
				<div class="stack-gap" data-session-type="ssh">
					<div class="field-row">
						<label class="field"><span>호스트</span><input name="hostName" value="${existing?.sessionType === 'wsl' ? '' : (existing?.hostName || '')}" placeholder="192.168.0.10"></label>
						<label class="field"><span>포트</span><input name="portNumber" type="number" value="${existing?.portNumber || 22}"></label>
					</div>
					<div class="field-row">
						<label class="field"><span>사용자명</span><input name="userName" value="${existing?.sessionType === 'wsl' ? '' : (existing?.userName || '')}"></label>
						<label class="field"><span>인증 방식</span>
							<select name="authMethod">
								<option value="password" ${(existing?.authMethod || 'password') === 'password' ? 'selected' : ''}>비밀번호</option>
								<option value="openssh-key" ${existing?.authMethod === 'openssh-key' ? 'selected' : ''}>OpenSSH 개인키</option>
							</select>
						</label>
					</div>
					<div class="stack-gap" data-auth-section="password">
						<label class="field"><span>비밀번호 (암호화 저장${existing?.hasPassword ? ' · 비워두면 유지' : ''})</span><input name="password" type="password" autocomplete="new-password"></label>
					</div>
					<div class="stack-gap" data-auth-section="openssh-key" hidden>
						<label class="field"><span>개인키 내용 (PEM${existing?.hasPrivateKey ? ' · 비워두면 유지' : ''})</span><textarea name="privateKey" class="code-textarea compact-ta" placeholder="-----BEGIN OPENSSH PRIVATE KEY-----"></textarea></label>
						<label class="field"><span>개인키 패스프레이즈 (선택${existing?.hasPassphrase ? ' · 비워두면 유지' : ''})</span><input name="passphrase" type="password" autocomplete="new-password"></label>
					</div>
					<label class="field"><span><input type="checkbox" name="useLocalBridge" ${existing?.useLocalBridge ? 'checked' : ''}> 내 PC(로컬 브리지 127.0.0.1)에서 연결 (사내망 · VPN · 로컬망)</span></label>
				</div>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">암호화하여 저장</button>
				</div>
			</form>`;
		const typeSelect = qs('select[name="sessionType"]', body);
		const sshSection = qs('[data-session-type="ssh"]', body);
		const wslSection = qs('[data-session-type="wsl"]', body);
		const authMethodSelect = qs('select[name="authMethod"]', body);
		const pwSection = qs('[data-auth-section="password"]', body);
		const keySection = qs('[data-auth-section="openssh-key"]', body);
		const syncFormSections = () => {
			const isWsl = typeSelect.value === 'wsl';
			sshSection.hidden = isWsl;
			wslSection.hidden = !isWsl;
			qs('input[name="wslTarget"]', body).required = isWsl;
			qs('input[name="hostName"]', body).required = !isWsl;
			qs('input[name="portNumber"]', body).required = !isWsl;
			qs('input[name="userName"]', body).required = !isWsl;
			const isKey = authMethodSelect.value === 'openssh-key' || authMethodSelect.value === 'ppk';
			pwSection.hidden = isKey;
			keySection.hidden = !isKey;
		};
		typeSelect.addEventListener('change', syncFormSections);
		authMethodSelect.addEventListener('change', syncFormSections);
		syncFormSections();
		qs('#m-cancel', body).addEventListener('click', close);
		qs('form', body).addEventListener('submit', async e => {
			e.preventDefault();
			const fd = new FormData(e.currentTarget);
			const payload = Object.fromEntries(fd.entries());
			payload.sessionType = typeSelect.value === 'wsl' ? 'wsl' : 'ssh';
			payload.parentId = targetParentId;
			if (payload.sessionType === 'wsl') {
				const dismissed = new Set(loadLocalJson('htools.vssh.dismissedWslTargets', []));
				if (payload.wslTarget && dismissed.delete(payload.wslTarget.trim())) {
					localStorage.setItem('htools.vssh.dismissedWslTargets', JSON.stringify([...dismissed]));
				}
			} else {
				payload.portNumber = Number(payload.portNumber) || 22;
				payload.useLocalBridge = fd.get('useLocalBridge') === 'on';
				if (payload.authMethod === 'password') {
					delete payload.privateKey;
					delete payload.passphrase;
				} else {
					delete payload.password;
				}
			}
			try {
				if (existing) {
					await api(`/api/vssh/sessions/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: payload });
				} else {
					await api('/api/vssh/sessions', { method: 'POST', body: payload });
				}
				close();
				await loadVsshTree();
				toast('세션을 암호화 파일에 저장했습니다.');
			} catch (err) {
				toast(err.message);
			}
		});
	});
}

function fitActiveSshTerminal() {
	const panes = getAllPanes(state.vssh.layout);
	if (!panes.length) return;
	requestAnimationFrame(() => {
		for (const pane of panes) {
			const tab = state.vssh.tabs.find(t => t.tabId === pane.activeTabId);
			if (tab?.kind === 'ssh' && tab.opened && tab.fitAddon && tab.container?.isConnected) {
				try {
					tab.fitAddon.fit();
					tab.term?.refresh?.(0, Math.max(0, tab.term.rows - 1));
				} catch { /* ignore */ }
			}
		}
	});
}

function getActiveSftpSession() {
	const active = state.vssh.tabs.find(t => t.tabId === state.vssh.activeTabId) || state.vssh.tabs[0] || null;
	if (!active) return null;
	return {
		sessionId: active.sessionId,
		sessionTitle: active.sessionTitle || active.title,
		isLocalWsl: Boolean(active.isLocalWsl),
		useLocalBridge: Boolean(active.useLocalBridge),
		wslTarget: active.wslTarget || null
	};
}

function getCurrentSftpPath(sessionId) {
	return state.vssh.sftpPathBySession.get(sessionId) || '.';
}

// ── Local WSL Bridge Client (Auto-wired in vs Hoon, or 127.0.0.1:3081 agent in browser) ─
async function bridgeApi(path, options = {}) {
	const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
	const init = {
		headers: {
			'Content-Type': 'application/json',
			...(state.localBridge.token ? { 'X-Htools-Agent-Token': state.localBridge.token } : {}),
			...(options.headers || {})
		},
		...options
	};
	if (init.body && typeof init.body === 'object' && !(init.body instanceof Uint8Array) && !(init.body instanceof ArrayBuffer) && !(init.body instanceof Blob)) {
		init.body = JSON.stringify(init.body);
	}
	const res = await fetch(`${base}${path}`, init);
	const ct = res.headers.get('content-type') || '';
	const data = ct.includes('application/json') ? await res.json() : await res.text();
	if (!res.ok) {
		const err = new Error(typeof data === 'object' && data?.error ? data.error : `로컬 브리지 오류 (${res.status})`);
		err.status = res.status;
		throw err;
	}
	return data;
}

function syncLocalBridgeSettingsUi() {
	const urlInput = qs('#settings-bridge-url');
	const tokInput = qs('#settings-bridge-token');
	const statusEl = qs('#settings-bridge-status');
	if (!urlInput || !tokInput || !statusEl) return;
	urlInput.value = state.localBridge.url || 'http://127.0.0.1:3081';
	tokInput.value = state.localBridge.fromVshoon ? '' : (state.localBridge.token || '');
	statusEl.textContent = state.localBridge.fromVshoon
		? '상태: vs Hoon 내장 로컬 브리지 자동 연결됨'
		: (state.localBridge.token ? `설정된 주소: ${state.localBridge.url}` : '상태: 미연결 (htools-agent.cjs 다운로드 후 node htools-agent.cjs --install 실행)');
}

async function downloadViaFetch(url, fallbackFilename, headers = {}, fetchOptions = {}) {
	try {
		const res = await fetch(url, { credentials: 'include', headers, ...fetchOptions });
		if (!res.ok) {
			const ct = res.headers.get('content-type') || '';
			const data = ct.includes('application/json') ? await res.json().catch(() => null) : null;
			throw new Error(data?.error || `다운로드 실패 (${res.status})`);
		}
		const ct = res.headers.get('content-type') || '';
		if (ct.includes('text/html')) {
			throw new Error('Htools 서버가 구버전입니다. 서버를 재시작한 뒤 다시 시도하세요.');
		}
		const blob = await res.blob();
		const disp = res.headers.get('content-disposition') || '';
		const utf8Match = /filename\*=UTF-8''([^;]+)/i.exec(disp);
		const plainMatch = /filename="?([^";]+)"?/i.exec(disp);
		const fileName = utf8Match ? decodeURIComponent(utf8Match[1]) : (plainMatch?.[1] || fallbackFilename);
		const objUrl = URL.createObjectURL(blob);
		const a = document.createElement('a');
		a.href = objUrl;
		a.download = fileName;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
	} catch (err) {
		toast(err instanceof Error ? err.message : String(err));
	}
}

function downloadLocalBridgeAgent() {
	void downloadViaFetch('/api/agent/download', 'htools-agent.cjs');
}

function openLocalBridgeSetupModal(errorMessage = '', options = {}) {
	const openWslAfter = options.openWslAfter !== false;
	openModal('로컬 브리지 연결 (WSL · SSH · DB)', (body, close) => {
		body.innerHTML = `
			<form class="stack-gap">
				<p style="margin:0;line-height:1.6;font-size:12.5px">
					내 PC의 로컬 WSL 또는 사내망·VPN의 SSH/DB에 루프백(<code>127.0.0.1</code>)으로 직접 연결하려면 PC에서 단일 파일 에이전트를 실행하세요. (<code>npm install</code> 불필요, Node.js만 필요)<br>
					1. 아래 버튼으로 <code>htools-agent.cjs</code> 다운로드<br>
					2. 터미널에서 <code>node htools-agent.cjs --install</code> 실행 (창 닫아도 유지 + 재부팅 시 자동 실행; 1회 백그라운드는 <code>--start</code>)<br>
					3. 출력된 토큰을 아래에 붙여넣기
				</p>
				<div class="btn-row">
					<button type="button" class="btn small" id="m-bridge-download">에이전트 파일 다운로드 (htools-agent.cjs)</button>
					<button type="button" class="btn small" id="m-bridge-copy-cmd">실행 명령 복사</button>
				</div>
				<p id="m-bridge-err" class="form-error" ${errorMessage ? '' : 'hidden'}></p>
				<label class="field"><span>로컬 브리지 주소</span><input id="m-bridge-url" required></label>
				<label class="field"><span>브리지 토큰 (실행 터미널에 표시됨 · 1회 저장)</span><input id="m-bridge-token" type="password" required placeholder="터미널에 출력된 토큰 붙여넣기"></label>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">${openWslAfter ? '연결 확인 및 WSL 열기' : '연결 확인 및 저장'}</button>
				</div>
			</form>`;
		if (errorMessage) qs('#m-bridge-err', body).textContent = errorMessage;
		qs('#m-bridge-url', body).value = state.localBridge.url || 'http://127.0.0.1:3081';
		qs('#m-bridge-token', body).value = state.localBridge.token || '';
		qs('#m-bridge-download', body).addEventListener('click', downloadLocalBridgeAgent);
		qs('#m-bridge-copy-cmd', body).addEventListener('click', () => {
			void copyTextToClipboard('node htools-agent.cjs --install');
			toast('실행 명령(node htools-agent.cjs --install)을 복사했습니다.');
		});
		qs('#m-cancel', body).addEventListener('click', close);
		qs('form', body).addEventListener('submit', async e => {
			e.preventDefault();
			const url = qs('#m-bridge-url', body).value.trim().replace(/\/+$/, '');
			const token = qs('#m-bridge-token', body).value.trim();
			state.localBridge.url = url;
			state.localBridge.token = token;
			state.localBridge.fromVshoon = false;
			try {
				const data = await bridgeApi('/api/wsl/distros');
				localStorage.setItem('htools.localBridge.url', url);
				localStorage.setItem('htools.localBridge.token', token);
				syncLocalBridgeSettingsUi();
				close();
				if (openWslAfter) {
					handleWslTargetsList(data.targets || []);
				} else {
					toast('로컬 브리지 연결을 저장했습니다.');
					options.onConnected?.();
				}
			} catch (err) {
				const errEl = qs('#m-bridge-err', body);
				errEl.textContent = err.message || '로컬 브리지(127.0.0.1:3081)에 연결할 수 없습니다. PC에서 에이전트가 실행 중인지 확인하세요.';
				errEl.hidden = false;
			}
		});
	});
}

async function prepareLocalBridgeSshSession(sessionId) {
	if (!state.localBridge.token) {
		openLocalBridgeSetupModal('내 PC(로컬 브리지) SSH 연결을 위해 에이전트를 먼저 연결하세요.', { openWslAfter: false });
		throw new Error('로컬 브리지(127.0.0.1:3081) 토큰이 설정되지 않았습니다.');
	}
	const { session } = await api(`/api/vssh/sessions/${encodeURIComponent(sessionId)}/connect-info`, { method: 'POST' });
	const prep = await bridgeApi('/api/ssh/prepare', { method: 'POST', body: { session } });
	return { session, ticketId: prep.ticketId };
}

async function resolveDbProfileForLocalBridge(profileId) {
	if (!state.localBridge.token) {
		openLocalBridgeSetupModal('내 PC(로컬 브리지) DB 연결을 위해 에이전트를 먼저 연결하세요.', { openWslAfter: false });
		throw new Error('로컬 브리지(127.0.0.1:3081) 토큰이 설정되지 않았습니다.');
	}
	const { profile } = await api(`/api/dbconn/profiles/${encodeURIComponent(profileId)}/connect-info`, { method: 'POST' });
	return profile;
}

function handleWslTargetsList(targets) {
	if (!targets.length) {
		toast('설치된 WSL 배포판을 찾지 못했습니다.');
		return;
	}
	if (targets.length === 1) {
		connectLocalWslTarget(targets[0]);
		return;
	}
	openModal('로컬 WSL 배포판 선택', (body, close) => {
		body.innerHTML = '<div id="m-wsl-list" class="tree-list" style="max-height:280px;overflow-y:auto"></div>';
		const list = qs('#m-wsl-list', body);
		for (const t of targets) {
			const row = document.createElement('div');
			row.className = 'tree-row';
			row.innerHTML = `<span class="tree-icon">${SVG_ICONS.terminal}</span><span class="tree-name"></span>`;
			qs('.tree-name', row).textContent = t.name;
			row.addEventListener('click', () => {
				close();
				connectLocalWslTarget(t);
			});
			list.append(row);
		}
	});
}

async function openLocalWslPicker() {
	closeDrawer();
	if (!state.localBridge.token) {
		openLocalBridgeSetupModal();
		return;
	}
	try {
		const data = await bridgeApi('/api/wsl/distros');
		handleWslTargetsList(data.targets || []);
	} catch (err) {
		openLocalBridgeSetupModal(err.message || '로컬 WSL 브리지에 연결할 수 없습니다.');
	}
}

function getVsshTabById(tabId) {
	return state.vssh.tabs.find(t => t.tabId === tabId) || null;
}

function getAllSshTerminalTabIds() {
	return state.vssh.tabs.filter(t => t.kind === 'ssh').map(t => t.tabId);
}

function getBroadcastTargetTabs(sourceTab) {
	if (!sourceTab || sourceTab.kind !== 'ssh') return [];
	const targetIds = getBroadcastTargetTabIds(
		state.vssh.broadcastTabIds,
		sourceTab.tabId,
		getAllSshTerminalTabIds()
	);
	return targetIds
		.map(id => getVsshTabById(id))
		.filter(t => t && t.kind === 'ssh' && t.ws?.readyState === 1);
}

function sendInputToTerminalTab(sourceTab, data, broadcast = true) {
	if (!sourceTab || !data) return;
	const targets = broadcast ? getBroadcastTargetTabs(sourceTab) : [sourceTab];
	for (const target of targets) {
		if (target.ws?.readyState !== 1) continue;
		try {
			target.ws.send(JSON.stringify({ type: 'input', data }));
		} catch { /* ignore */ }
	}
}

function pasteTextIntoTerminalTab(sourceTab, text) {
	if (!sourceTab || !text) return;
	const targets = getBroadcastTargetTabs(sourceTab);
	for (const target of targets) {
		const bracketedPasteMode = usesBracketedPaste(target);
		const payload = formatTerminalPastePayload(text, bracketedPasteMode);
		try {
			target.ws.send(JSON.stringify({ type: 'input', data: payload }));
		} catch { /* ignore */ }
	}
}

function extractImageFromDataTransfer(dt) {
	if (!dt) return null;
	if (dt.items) {
		let fallbackImg = null;
		for (const item of Array.from(dt.items)) {
			if (item.kind === 'file' && item.type && item.type.startsWith('image/')) {
				const file = item.getAsFile();
				if (file) {
					if (item.type === 'image/png') return file;
					if (!fallbackImg) fallbackImg = file;
				}
			}
		}
		if (fallbackImg) return fallbackImg;
	}
	if (dt.files) {
		for (const file of Array.from(dt.files)) {
			if (file.type && file.type.startsWith('image/')) return file;
		}
	}
	return null;
}

async function readClipboardPayload() {
	try {
		if (navigator.clipboard?.read) {
			const items = await navigator.clipboard.read();
			let imageBlob = null;
			let plainText = '';
			for (const item of items) {
				if (!plainText && item.types.includes('text/plain')) {
					try {
						plainText = await (await item.getType('text/plain')).text();
					} catch { /* ignore */ }
				}
				if (!imageBlob) {
					const imgType = item.types.includes('image/png')
						? 'image/png'
						: item.types.find(t => t.startsWith('image/'));
					if (imgType) {
						try {
							imageBlob = await item.getType(imgType);
						} catch { /* ignore */ }
					}
				}
			}
			if (shouldTreatAsImagePaste(Boolean(imageBlob), plainText)) {
				return { kind: 'image', blob: imageBlob };
			}
			if (plainText) {
				return { kind: 'text', text: plainText };
			}
		}
	} catch {
		// Fallback to text clipboard (non-HTTPS or browser without clipboard.read)
	}
	const text = await readTextFromClipboard();
	return text ? { kind: 'text', text } : null;
}

async function uploadBufferToTargetSession(targetTab, arrayBuffer, fileName) {
	const tryUpload = async destPath => {
		let res;
		if (targetTab.isLocalWsl) {
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/fs/upload?target=${encodeURIComponent(targetTab.wslTarget || 'local')}&path=${encodeURIComponent(destPath)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: arrayBuffer
			});
		} else if (targetTab.useLocalBridge) {
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/ssh/sftp/upload?sessionId=${encodeURIComponent(targetTab.sessionId)}&path=${encodeURIComponent(destPath)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: arrayBuffer
			});
		} else {
			res = await fetch(`/api/vssh/sftp/upload?sessionId=${encodeURIComponent(targetTab.sessionId)}&path=${encodeURIComponent(destPath)}`, {
				method: 'POST',
				credentials: 'include',
				body: arrayBuffer
			});
		}
		if (!res.ok) {
			const err = await res.json().catch(() => ({ error: `업로드 실패 (${res.status})` }));
			throw new Error(err.error || '업로드 실패');
		}
		return destPath;
	};

	const tmpDest = `/tmp/${fileName}`;
	try {
		return await tryUpload(tmpDest);
	} catch (firstErr) {
		const fallbackDir = getCurrentSftpPath(targetTab.sessionId);
		if (fallbackDir && fallbackDir !== '.' && fallbackDir !== '/tmp') {
			return await tryUpload(joinPosixPath(fallbackDir, fileName));
		}
		throw firstErr;
	}
}

async function pasteImageBlobIntoTerminalTab(sourceTab, blob, explicitName = '') {
	if (!sourceTab || sourceTab.kind !== 'ssh' || !blob) return;
	const targets = getBroadcastTargetTabs(sourceTab);
	if (!targets.length) {
		toast('연결된 터미널이 없어 이미지를 붙여넣을 수 없습니다.');
		return;
	}
	try {
		const mime = blob.type || 'image/png';
		const fileName = explicitName
			? sanitizeDroppedFileName(explicitName, mime)
			: buildClipboardImageFileName(mime);
		const arrayBuffer = await blob.arrayBuffer();

		// Deduplicate uploads when multiple broadcast-active tabs point to the same session/WSL distro
		const uploadedPathBySessionKey = new Map();
		let lastUploadedPath = '';
		for (const target of targets) {
			const sessionKey = target.isLocalWsl ? `wsl:${target.wslTarget || 'local'}` : `ssh:${target.sessionId}`;
			let remotePath = uploadedPathBySessionKey.get(sessionKey);
			if (!remotePath) {
				remotePath = await uploadBufferToTargetSession(target, arrayBuffer, fileName);
				uploadedPathBySessionKey.set(sessionKey, remotePath);
			}
			lastUploadedPath = remotePath;
			const payload = formatTerminalPastePayload(remotePath, usesBracketedPaste(target));
			if (target.ws?.readyState === 1) {
				target.ws.send(JSON.stringify({ type: 'input', data: payload }));
			}
		}
		toast(`이미지를 붙여넣었습니다: ${lastUploadedPath}`);
	} catch (err) {
		toast(`이미지 붙여넣기 실패: ${err.message}`);
	}
}

async function pasteDroppedFilesIntoTerminalTab(sourceTab, fileList) {
	const files = Array.from(fileList || []);
	if (!files.length || !sourceTab || sourceTab.kind !== 'ssh') return;
	const targets = getBroadcastTargetTabs(sourceTab);
	if (!targets.length) {
		toast('연결된 터미널이 없어 파일을 붙여넣을 수 없습니다.');
		return;
	}
	try {
		const pathsByTarget = new Map(targets.map(t => [t.tabId, []]));
		for (const file of files) {
			const fileName = sanitizeDroppedFileName(file.name, file.type || 'application/octet-stream');
			const buf = await file.arrayBuffer();
			const uploadedByKey = new Map();
			for (const target of targets) {
				const sessionKey = target.isLocalWsl ? `wsl:${target.wslTarget || 'local'}` : `ssh:${target.sessionId}`;
				let remotePath = uploadedByKey.get(sessionKey);
				if (!remotePath) {
					remotePath = await uploadBufferToTargetSession(target, buf, fileName);
					uploadedByKey.set(sessionKey, remotePath);
				}
				pathsByTarget.get(target.tabId).push(remotePath);
			}
		}
		for (const target of targets) {
			const joined = (pathsByTarget.get(target.tabId) || []).join(' ');
			if (joined && target.ws?.readyState === 1) {
				const payload = formatTerminalPastePayload(joined, usesBracketedPaste(target));
				target.ws.send(JSON.stringify({ type: 'input', data: payload }));
			}
		}
		toast(`${files.length}개 파일을 업로드하고 터미널에 경로를 붙여넣었습니다.`);
	} catch (err) {
		toast(`파일 붙여넣기 실패: ${err.message}`);
	}
}

async function pasteClipboardIntoTerminalTab(sourceTab) {
	if (!sourceTab || sourceTab.kind !== 'ssh') return;
	const payload = await readClipboardPayload();
	if (!payload) return;
	if (payload.kind === 'image') {
		await pasteImageBlobIntoTerminalTab(sourceTab, payload.blob);
	} else if (payload.text) {
		pasteTextIntoTerminalTab(sourceTab, payload.text);
	}
}

function persistVsshSessionState() {
	try {
		if (!state.vssh.tabs.length) {
			sessionStorage.removeItem(VSSH_SESSION_STORAGE_KEY);
		sessionStorage.removeItem(DB_SESSION_STORAGE_KEY);
		state.dbconn.connectedProfileIds.clear();
		state.dbconn.catalogs.clear();
		state.dbconn.expandedProfiles.clear();
		state.dbconn.activeProfileId = null;
		dbSessionRestored = false;
			return;
		}
		const payload = {
			tabs: state.vssh.tabs.map(t => ({
				tabId: t.tabId,
				kind: t.kind,
				isLocalHost: Boolean(t.isLocalHost),
				isLocalWsl: Boolean(t.isLocalWsl),
				useLocalBridge: Boolean(t.useLocalBridge),
				wslTarget: t.wslTarget || null,
				sessionId: t.sessionId,
				sessionTitle: t.sessionTitle || t.title,
				title: t.title,
				remotePath: t.remotePath || null
			})),
			layout: state.vssh.layout,
			activePaneId: state.vssh.activePaneId,
			activeTabId: state.vssh.activeTabId,
			broadcastTabIds: [...state.vssh.broadcastTabIds],
			sftpVisible: state.vssh.sftpVisible,
			sftpPaths: [...state.vssh.sftpPathBySession.entries()]
		};
		sessionStorage.setItem(VSSH_SESSION_STORAGE_KEY, JSON.stringify(payload));
	} catch { /* ignore storage quota errors */ }
}

function connectPendingRestoredWslTabs() {
	if (!state.localBridge.token) return;
	for (const tab of state.vssh.tabs) {
		if (tab.kind === 'ssh' && (tab.isLocalWsl || tab.useLocalBridge) && tab._awaitingBridge) {
			tab._awaitingBridge = false;
			openSshSocketForTab(tab);
		}
	}
}

async function restoreVsshSessionState() {
	if (state.vssh.tabs.length) return;
	let saved = null;
	try {
		const raw = sessionStorage.getItem(VSSH_SESSION_STORAGE_KEY);
		if (raw) saved = JSON.parse(raw);
	} catch { /* ignore */ }
	if (!saved || !Array.isArray(saved.tabs) || !saved.tabs.length) return;

	if (Array.isArray(saved.sftpPaths)) {
		for (const [sid, p] of saved.sftpPaths) {
			if (typeof sid === 'string' && typeof p === 'string') {
				state.vssh.sftpPathBySession.set(sid, p);
			}
		}
	}

	const validSessionIds = new Set(state.vssh.sessions.map(s => s.id));
	const restoredTabs = [];
	for (const item of saved.tabs) {
		if (!item || typeof item.tabId !== 'string') continue;
		if (item.kind === 'ssh') {
			if (!item.isLocalWsl && !validSessionIds.has(item.sessionId)) continue;
			const liveSession = state.vssh.sessions.find(s => s.id === item.sessionId);
			const useLocalBridge = Boolean(item.useLocalBridge ?? liveSession?.useLocalBridge);
			const tab = {
				tabId: item.tabId,
				kind: 'ssh',
				isLocalWsl: Boolean(item.isLocalWsl),
				useLocalBridge,
				wslTarget: item.wslTarget || null,
				sessionId: item.sessionId,
				sessionTitle: item.sessionTitle || item.title,
				title: item.title,
				ws: null,
				term: null,
				fitAddon: null,
				container: null,
				stageEl: null,
				statusBarEl: null,
				status: '세션 복구 중...',
				connected: false,
				_awaitingBridge: Boolean((item.isLocalWsl || useLocalBridge) && !state.localBridge.token)
			};
			restoredTabs.push(tab);
		} else if (item.kind === 'file' && item.remotePath) {
			if (!item.isLocalHost && !item.isLocalWsl && !validSessionIds.has(item.sessionId)) continue;
			if (item.isLocalHost && !state.localBridge.token) continue;
			const liveSession = state.vssh.sessions.find(s => s.id === item.sessionId);
			const useLocalBridge = Boolean(item.useLocalBridge ?? liveSession?.useLocalBridge);
			try {
				let content = '';
				if (item.isLocalHost) {
					({ content } = await bridgeApi(`/api/local-fs/read-text?path=${encodeURIComponent(item.remotePath)}`));
				} else if (item.isLocalWsl) {
					if (state.localBridge.token) {
						({ content } = await bridgeApi(`/api/fs/read-text?target=${encodeURIComponent(item.wslTarget)}&path=${encodeURIComponent(item.remotePath)}`));
					}
				} else if (useLocalBridge) {
					if (state.localBridge.token) {
						const { session } = await prepareLocalBridgeSshSession(item.sessionId);
						({ content } = await bridgeApi('/api/ssh/sftp/read-text', { method: 'POST', body: { session, path: item.remotePath } }));
					}
				} else {
					({ content } = await api(`/api/vssh/sftp/read-text?sessionId=${encodeURIComponent(item.sessionId)}&path=${encodeURIComponent(item.remotePath)}`));
				}
				const tab = {
					tabId: item.tabId,
					kind: 'file',
					isLocalHost: Boolean(item.isLocalHost),
					isLocalWsl: Boolean(item.isLocalWsl),
					useLocalBridge,
					wslTarget: item.wslTarget || null,
					sessionId: item.sessionId,
					sessionTitle: item.sessionTitle || item.title,
					title: item.title,
					remotePath: item.remotePath,
					savedContent: content,
					content,
					dirty: false,
					fileStageEl: null,
					fileTextareaEl: null,
					fileDirtyEl: null
				};
				createRemoteFileStageElement(tab);
				restoredTabs.push(tab);
			} catch { /* skip unreadable remote file */ }
		}
	}

	if (!restoredTabs.length) {
		sessionStorage.removeItem(VSSH_SESSION_STORAGE_KEY);
		sessionStorage.removeItem(DB_SESSION_STORAGE_KEY);
		state.dbconn.connectedProfileIds.clear();
		state.dbconn.catalogs.clear();
		state.dbconn.expandedProfiles.clear();
		state.dbconn.activeProfileId = null;
		dbSessionRestored = false;
		return;
	}

	state.vssh.tabs = restoredTabs;
	const restoredIdSet = new Set(restoredTabs.map(t => t.tabId));

	// Restore layout tree if valid; otherwise place tabs into a single pane
	let layoutValid = false;
	if (saved.layout) {
		const panes = getAllPanes(saved.layout);
		for (const p of panes) {
			p.tabIds = (p.tabIds || []).filter(id => restoredIdSet.has(id));
			if (!p.tabIds.includes(p.activeTabId)) p.activeTabId = p.tabIds[0] || null;
		}
		const placed = new Set(panes.flatMap(p => p.tabIds));
		if (panes.length && panes.every(p => p.tabIds.length > 0) && placed.size === restoredTabs.length) {
			state.vssh.layout = saved.layout;
			layoutValid = true;
		}
	}
	if (!layoutValid) {
		state.vssh.layout = null;
		for (const t of restoredTabs) {
			const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, t.tabId);
			state.vssh.layout = added.root;
			state.vssh.activePaneId = added.paneId;
		}
	}

	state.vssh.broadcastTabIds = new Set(
		(saved.broadcastTabIds || []).filter(id => restoredIdSet.has(id))
	);

	for (const tab of restoredTabs) {
		if (tab.kind === 'ssh' && !tab._awaitingBridge) {
			openSshSocketForTab(tab);
		}
	}

	const targetTabId = restoredIdSet.has(saved.activeTabId) ? saved.activeTabId : restoredTabs[0].tabId;
	const targetPane = findPaneContainingTab(state.vssh.layout, targetTabId) || getAllPanes(state.vssh.layout)[0];
	state.vssh.activePaneId = targetPane?.id || null;
	state.vssh.activeTabId = targetTabId;

	renderVsshWorkspace();
	activateSshTab(targetTabId, state.vssh.activePaneId);
	if (saved.sftpVisible) {
		setSftpPanelVisible(true);
	}
	persistVsshSessionState();
}

function handleShiftClickBroadcastTab(clickedTabId, clickedPaneId) {
	const activeTab = getVsshTabById(state.vssh.activeTabId);
	const currentActiveSshId = activeTab?.kind === 'ssh' ? activeTab.tabId : null;
	state.vssh.broadcastTabIds = toggleBroadcastShiftClick(
		state.vssh.broadcastTabIds,
		clickedTabId,
		currentActiveSshId
	);
	persistVsshSessionState();
	if (!currentActiveSshId) {
		activateSshTab(clickedTabId, clickedPaneId);
		return;
	}
	updateVsshPaneTabBars();
	activeTab.term?.focus();
}

function enableBroadcastForTab(tabId) {
	const tab = getVsshTabById(tabId);
	if (!tab || tab.kind !== 'ssh') return;
	state.vssh.broadcastTabIds = enableBroadcastTab(state.vssh.broadcastTabIds, tabId);
	persistVsshSessionState();
	updateVsshPaneTabBars();
	toast(`동시 입력 활성화: ${tab.title} (${state.vssh.broadcastTabIds.size}개 탭)`);
}

function disableBroadcastForTab(tabId) {
	const tab = getVsshTabById(tabId);
	state.vssh.broadcastTabIds = disableBroadcastTab(state.vssh.broadcastTabIds, tabId);
	persistVsshSessionState();
	updateVsshPaneTabBars();
	if (tab) {
		toast(`동시 입력 비활성화: ${tab.title}`);
	}
}

function enableBroadcastForAllTabs() {
	const allIds = getAllSshTerminalTabIds();
	if (!allIds.length) return;
	state.vssh.broadcastTabIds = enableAllBroadcastTabs(allIds);
	persistVsshSessionState();
	updateVsshPaneTabBars();
	toast(`전체 SSH 탭(${allIds.length}개) 동시 입력을 활성화했습니다.`);
}

function disableBroadcastForAllTabs() {
	state.vssh.broadcastTabIds = disableAllBroadcastTabs();
	persistVsshSessionState();
	updateVsshPaneTabBars();
	toast('전체 SSH 탭 동시 입력을 비활성화했습니다.');
}

function connectLocalWslTarget(target) {
	const tabId = `wsl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
	const tab = {
		tabId,
		kind: 'ssh',
		isLocalWsl: true,
		wslTarget: target.id,
		sessionId: `wsl:${target.id}`,
		sessionTitle: target.name,
		title: target.name,
		ws: null,
		term: null,
		fitAddon: null,
		container: null,
		stageEl: null,
		statusBarEl: null,
		status: '로컬 WSL 연결 중...',
		connected: false
	};
	state.vssh.tabs.push(tab);
	const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
	state.vssh.layout = added.root;
	state.vssh.activePaneId = added.paneId;
	openSshSocketForTab(tab);
	renderVsshWorkspace();
	activateSshTab(tabId, added.paneId);
	setSftpPanelVisible(true);
}

function setSftpPanelVisible(visible) {
	const hasTab = state.vssh.tabs.length > 0;
	const show = Boolean(visible && hasTab);
	state.vssh.sftpVisible = show;
	qs('#vssh-sftp-panel').hidden = !show;
	qs('#vssh-panel-splitter').hidden = !show;
	syncLayoutControls();
	if (show) {
		const ctx = getActiveSftpSession();
		if (ctx) {
			qs('#sftp-session-label').textContent = `— ${ctx.sessionTitle}`;
			void loadSftpDir(getCurrentSftpPath(ctx.sessionId));
		}
		syncLocalSftpPaneVisibility(true);
	}
	persistVsshSessionState();
	fitActiveSshTerminal();
}

function connectSshSession(session) {
	if (session.sessionType === 'wsl') {
		if (!state.localBridge.token) {
			openLocalBridgeSetupModal('로컬 WSL에 연결하려면 로컬 브리지(127.0.0.1:3081)를 먼저 연결하세요.', {
				openWslAfter: false,
				onConnected: () => connectSshSession(session)
			});
			return;
		}
		connectLocalWslTarget({ id: session.wslTarget || session.hostName, name: session.sessionName });
		return;
	}
	if (session.useLocalBridge && !state.localBridge.token) {
		openLocalBridgeSetupModal('내 PC(로컬 브리지 127.0.0.1) 접속 옵션이 켜진 세션입니다. 에이전트를 먼저 연결하세요.', {
			openWslAfter: false,
			onConnected: () => connectSshSession(session)
		});
		return;
	}
	const tabId = `ssh-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
	const tab = {
		tabId,
		kind: 'ssh',
		useLocalBridge: Boolean(session.useLocalBridge),
		sessionId: session.id,
		sessionTitle: session.sessionName,
		title: session.sessionName,
		ws: null,
		term: null,
		fitAddon: null,
		container: null,
		stageEl: null,
		statusBarEl: null,
		status: session.useLocalBridge ? '로컬 브리지(127.0.0.1) 연결 준비 중...' : '연결 준비 중...',
		connected: false
	};
	state.vssh.tabs.push(tab);
	const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
	state.vssh.layout = added.root;
	state.vssh.activePaneId = added.paneId;
	openSshSocketForTab(tab);
	renderVsshWorkspace();
	activateSshTab(tabId, added.paneId);
	setSftpPanelVisible(true);
}

function syncSshTabStatusBar(tab) {
	if (!tab?.statusBarEl) return;
	tab.statusBarEl.textContent = `${tab.title} — ${tab.status}`;
	tab.statusBarEl.hidden = Boolean(tab.connected);
}

function ensureTerminalInstanceForTab(tab) {
	if (tab.term) return;
	const stageEl = document.createElement('div');
	stageEl.className = 'vssh-terminal-stage';
	const statusBarEl = document.createElement('div');
	statusBarEl.className = 'status-strip';
	statusBarEl.hidden = true;
	const xtermHost = document.createElement('div');
	xtermHost.className = 'xterm-host';
	const container = document.createElement('div');
	container.style.width = '100%';
	container.style.height = '100%';
	xtermHost.append(container);
	stageEl.append(statusBarEl, xtermHost);

	tab.stageEl = stageEl;
	tab.statusBarEl = statusBarEl;
	tab.container = container;

	const theme = getTerminalTheme();
	container.style.background = theme.background;
	container.dataset.terminal = ghostty ? 'ghostty' : 'xterm';
	const TerminalCtor = ghostty?.Terminal ?? window.Terminal;
	const FitAddonCtor = ghostty?.FitAddon ?? window.FitAddon?.FitAddon;
	const term = new TerminalCtor({
		cursorBlink: true,
		cursorStyle: 'block',
		fontSize: window.innerWidth <= 768 ? Math.min(13, terminalPrefs.fontSize) : terminalPrefs.fontSize,
		lineHeight: terminalPrefs.lineHeight,
		fontFamily: getEffectiveTerminalFontFamily(),
		fontWeight: 'normal',
		fontWeightBold: 'bold',
		minimumContrastRatio: terminalPrefs.minimumContrastRatio,
		scrollback: 50000,
		// Codex requests key release events through this protocol, which puts escape
		// sequences between Korean syllables in xterm.js. Shift+Enter does not need it.
		vtExtensions: { kittyKeyboard: Boolean(ghostty) },
		theme
	});
	const fitAddon = FitAddonCtor ? new FitAddonCtor() : null;
	if (fitAddon) term.loadAddon(fitAddon);
	term.onData(data => {
		// Reply to keyboard protocol queries only on the connection that sent them.
		sendInputToTerminalTab(tab, data, !/^\x1b\[\?\d+u$/.test(data));
	});
	term.onResize(({ cols, rows }) => {
		if (tab.ws?.readyState === 1) {
			tab.ws.send(JSON.stringify({ type: 'resize', cols, rows }));
		}
	});
	// Match vs Hoon VSsh: drag-select copies immediately (both onSelectionChange + trusted mouseup gesture)
	term.onSelectionChange(() => {
		const sel = term.getSelection();
		if (sel) void copyTextToClipboard(sel);
	});
	container.addEventListener('mouseup', () => {
		const sel = term.getSelection();
		if (sel) void copyTextToClipboard(sel);
	});
	const sendNewline = () => {
		// Use bracketed paste where supported. Otherwise encode Shift+Enter as CSI u.
		for (const target of getBroadcastTargetTabs(tab)) {
			const data = usesBracketedPaste(target) ? formatTerminalPastePayload('\n', true) : '\x1b[13;2u';
			sendInputToTerminalTab(target, data, false);
		}
	};
	const ime = ghostty ? createGhosttyImeAddon(sendNewline) : createTerminalImeAddon(sendNewline);
	// Ctrl+C copies when text is selected; Ctrl+V lets native paste fire (images + text even on HTTP); Ctrl+Shift+V reads clipboard API
	const allowTerminalKey = e => {
		if (e.type !== 'keydown') return !ime.composing;
		const enter = e.key === 'Enter' || e.code === 'Enter' || e.code === 'NumpadEnter' || e.keyCode === 13;
		if (enter) {
			return true;
		}
		const mod = e.ctrlKey || e.metaKey;
		const key = e.key.toLowerCase();
		if (mod && !e.shiftKey && !e.altKey && key === 'c' && term.hasSelection()) {
			void copyTextToClipboard(term.getSelection());
			term.clearSelection();
			return false;
		}
		if (mod && !e.shiftKey && !e.altKey && key === 'v') {
			const triggerAt = Date.now();
			setTimeout(() => {
				if ((tab._lastPasteHandledAt || 0) < triggerAt) {
					void pasteClipboardIntoTerminalTab(tab);
				}
			}, 60);
			return false;
		}
		if (mod && e.shiftKey && !e.altKey && key === 'v') {
			e.preventDefault();
			void pasteClipboardIntoTerminalTab(tab);
			return false;
		}
		if (e.altKey && !mod && !e.shiftKey && key === 'v') {
			e.preventDefault();
			void readClipboardPayload().then(payload => {
				if (payload?.kind === 'image') {
					void pasteImageBlobIntoTerminalTab(tab, payload.blob);
				} else {
					sendInputToTerminalTab(tab, '\x1bv');
				}
			});
			return false;
		}
		// Let the browser finish the composition. A shortcut such as Win+Shift+S
		// can otherwise make xterm send the text before the native compositionend.
		return !ime.composing && !e.isComposing;
	};
	// Ghostty treats true as handled and prevents default, including native paste.
	if (ghostty) {
		container.addEventListener('keydown', event => {
			if (!ime.composing && !event.isComposing && !allowTerminalKey(event)) event.stopImmediatePropagation();
		}, true);
	} else {
		term.attachCustomKeyEventHandler(allowTerminalKey);
	}
	tab.terminalImeAddon = ime;
	container.addEventListener('paste', e => {
		tab._lastPasteHandledAt = Date.now();
		const dt = e.clipboardData;
		if (!dt) return;
		const plainText = dt.getData('text/plain') || '';
		const imageFile = extractImageFromDataTransfer(dt);
		e.preventDefault();
		e.stopImmediatePropagation();
		if (shouldTreatAsImagePaste(Boolean(imageFile), plainText, imageFile?.name || '')) {
			void pasteImageBlobIntoTerminalTab(tab, imageFile);
		} else if (plainText) {
			pasteTextIntoTerminalTab(tab, plainText);
		}
	}, true);
	container.addEventListener('contextmenu', async e => {
		e.preventDefault();
		e.stopPropagation();
		const pane = findPaneContainingTab(state.vssh.layout, tab.tabId);
		if (pane) focusVsshPane(pane.id);
		await pasteClipboardIntoTerminalTab(tab);
		term.focus();
	});
	tab.term = term;
	tab.fitAddon = fitAddon;
}

function attachSshWebSocketEvents(tab, ws) {
	tab.ws = ws;
	tab.connected = false;
	syncSshTabStatusBar(tab);

	ws.addEventListener('open', () => {
		if (tab.term) ws.send(JSON.stringify({ type: 'resize', cols: tab.term.cols, rows: tab.term.rows }));
	});
	ws.addEventListener('message', event => {
		let msg;
		try { msg = JSON.parse(event.data); } catch { return; }
		if (msg.type === 'output' && tab.term) {
			// Programs such as tmux and Claude Code request mouse reporting, which stops drag selection.
			tab.mouseFilter ??= createMouseReportingFilter();
			const data = terminalPrefs.mouseReporting ? msg.data : tab.mouseFilter(msg.data);
			if (ghostty && !tab.opened) {
				(tab.pendingOutput ??= []).push(data);
			} else {
				tab.term.write(data);
			}
		} else if (msg.type === 'status') {
			tab.status = msg.message || msg.state;
			tab.connected = msg.state === 'connected';
			syncSshTabStatusBar(tab);
		}
	});
	ws.addEventListener('close', () => {
		if (tab.ws !== ws) return;
		tab.connected = false;
		tab.status = '연결 종료됨';
		syncSshTabStatusBar(tab);
	});
}

function openSshSocketForTab(tab, options = {}) {
	if (tab.ws) {
		try { tab.ws.close(); } catch { /* ignore */ }
	}
	ensureTerminalInstanceForTab(tab);
	const reconnectFlag = options.reconnect ? '&reconnect=1' : '';
	if (options.reconnect && tab.term) {
		try { tab.term.reset(); } catch { /* ignore */ }
	}

	if (tab.isLocalWsl) {
		const base = new URL(state.localBridge.url || 'http://127.0.0.1:3081');
		const wsProto = base.protocol === 'https:' ? 'wss:' : 'ws:';
		const wsUrl = `${wsProto}//${base.host}/ws/wsl?target=${encodeURIComponent(tab.wslTarget || 'local')}&terminalId=${encodeURIComponent(tab.tabId)}&token=${encodeURIComponent(state.localBridge.token || '')}${reconnectFlag}`;
		attachSshWebSocketEvents(tab, new WebSocket(wsUrl));
		return;
	}

	if (tab.useLocalBridge) {
		tab.status = '로컬 브리지(127.0.0.1) 연결 준비 중...';
		tab.connected = false;
		syncSshTabStatusBar(tab);
		void prepareLocalBridgeSshSession(tab.sessionId).then(({ ticketId }) => {
			const base = new URL(state.localBridge.url || 'http://127.0.0.1:3081');
			const wsProto = base.protocol === 'https:' ? 'wss:' : 'ws:';
			const wsUrl = `${wsProto}//${base.host}/ws/ssh?ticketId=${encodeURIComponent(ticketId)}&terminalId=${encodeURIComponent(tab.tabId)}&token=${encodeURIComponent(state.localBridge.token || '')}${reconnectFlag}`;
			attachSshWebSocketEvents(tab, new WebSocket(wsUrl));
		}).catch(err => {
			tab.connected = false;
			tab.status = `로컬 브리지 오류: ${err.message}`;
			syncSshTabStatusBar(tab);
			toast(tab.status);
		});
		return;
	}

	const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
	const wsUrl = `${proto}//${location.host}/ws/ssh?sessionId=${encodeURIComponent(tab.sessionId)}&terminalId=${encodeURIComponent(tab.tabId)}${reconnectFlag}`;
	attachSshWebSocketEvents(tab, new WebSocket(wsUrl));
}

function createRemoteFileStageElement(tab) {
	const stage = document.createElement('div');
	stage.className = 'vssh-file-stage';
	const bar = document.createElement('div');
	bar.className = 'remote-file-bar';
	const pathSpan = document.createElement('span');
	pathSpan.className = 'muted';
	pathSpan.textContent = `${tab.sessionTitle} : ${tab.remotePath}`;
	const rightRow = document.createElement('div');
	rightRow.className = 'btn-row';
	const dirtyDot = document.createElement('span');
	dirtyDot.className = 'dirty-dot';
	dirtyDot.textContent = '● 저장 안 됨';
	dirtyDot.hidden = !tab.dirty;
	const saveBtn = document.createElement('button');
	saveBtn.type = 'button';
	saveBtn.className = 'btn small primary';
	saveBtn.textContent = '저장 (Ctrl+S)';
	saveBtn.addEventListener('click', () => void saveRemoteFileTab(tab));
	rightRow.append(dirtyDot, saveBtn);
	bar.append(pathSpan, rightRow);

	const ta = document.createElement('textarea');
	ta.className = 'code-textarea';
	ta.spellcheck = false;
	ta.value = tab.content;
	ta.addEventListener('input', () => {
		tab.content = ta.value;
		tab.dirty = tab.content !== tab.savedContent;
		dirtyDot.hidden = !tab.dirty;
		updateVsshPaneTabBars();
	});
	ta.addEventListener('keydown', e => {
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			void saveRemoteFileTab(tab);
		} else if (e.key === 'Tab') {
			e.preventDefault();
			const start = ta.selectionStart;
			const end = ta.selectionEnd;
			ta.value = `${ta.value.slice(0, start)}\t${ta.value.slice(end)}`;
			ta.selectionStart = ta.selectionEnd = start + 1;
			ta.dispatchEvent(new Event('input'));
		}
	});
	stage.append(bar, ta);
	tab.fileStageEl = stage;
	tab.fileTextareaEl = ta;
	tab.fileDirtyEl = dirtyDot;
	return stage;
}

function focusVsshPane(paneId) {
	const pane = findPaneById(state.vssh.layout, paneId);
	if (!pane) return;
	const prevTab = getVsshTabById(state.vssh.activeTabId);
	state.vssh.activePaneId = pane.id;
	state.vssh.activeTabId = pane.activeTabId;
	const nextTab = getVsshTabById(pane.activeTabId);

	qsa('.vssh-pane', qs('#vssh-panes-root')).forEach(el => {
		el.classList.toggle('focused', el.dataset.paneId === pane.id);
	});
	const mobileKeys = qs('#vssh-mobile-keys');
	if (mobileKeys) mobileKeys.hidden = !nextTab || nextTab.kind !== 'ssh';

	if (nextTab && state.vssh.sftpVisible) {
		qs('#sftp-session-label').textContent = `— ${nextTab.sessionTitle || nextTab.title}`;
		if (!prevTab || prevTab.sessionId !== nextTab.sessionId) {
			void loadSftpDir(getCurrentSftpPath(nextTab.sessionId));
		}
	}
	persistVsshSessionState();
}

function mountActiveTabInPaneElement(pane, paneEl) {
	const body = qs(':scope > .vssh-pane-body', paneEl);
	if (!body) return;
	const dropLayer = qs(':scope > .vssh-drop-layer', body);
	const tab = getVsshTabById(pane.activeTabId);

	for (const child of Array.from(body.children)) {
		if (child !== dropLayer) child.remove();
	}
	paneEl.classList.toggle('broadcast-pane', Boolean(tab && tab.kind === 'ssh' && state.vssh.broadcastTabIds.has(tab.tabId)));
	if (!tab) return;

	if (tab.kind === 'file') {
		const stage = tab.fileStageEl || createRemoteFileStageElement(tab);
		body.insertBefore(stage, dropLayer);
	} else {
		body.insertBefore(tab.stageEl, dropLayer);
		syncSshTabStatusBar(tab);
		if (!tab.opened) {
			tab.term.open(tab.container);
			tab.term.loadAddon(tab.terminalImeAddon);
			if (!ghostty && params.get('imeDebug') === '1') {
				void import('./imeDebug.js?v=48').then(({ showImeEvents }) => showImeEvents(tab.term, tab.container));
			}
			tab.opened = true;
			for (const chunk of tab.pendingOutput ?? []) tab.term.write(chunk);
			tab.pendingOutput = undefined;
		}
		const theme = getTerminalTheme();
		tab.term.options.theme = theme;
		tab.container.style.background = theme.background;
	}
}

function activateSshTab(tabId, preferredPaneId = null) {
	const prev = getVsshTabById(state.vssh.activeTabId);
	if (!tabId) {
		state.vssh.activeTabId = null;
		state.vssh.activePaneId = null;
		renderVsshWorkspace();
		setSftpPanelVisible(false);
		return;
	}

	const pane = (preferredPaneId && findPaneById(state.vssh.layout, preferredPaneId))
		|| findPaneContainingTab(state.vssh.layout, tabId);
	if (!pane) return;

	const changedPaneTab = pane.activeTabId !== tabId;
	pane.activeTabId = tabId;
	state.vssh.activePaneId = pane.id;
	state.vssh.activeTabId = tabId;

	const paneEl = qs(`.vssh-pane[data-pane-id="${CSS.escape(pane.id)}"]`, qs('#vssh-panes-root'));
	if (!paneEl) {
		renderVsshWorkspace();
	} else {
		if (changedPaneTab || !qs(':scope > .vssh-pane-body > .vssh-terminal-stage, :scope > .vssh-pane-body > .vssh-file-stage', paneEl)) {
			mountActiveTabInPaneElement(pane, paneEl);
		}
		updateVsshPaneTabBars();
	}

	const tab = getVsshTabById(tabId);
	const mobileKeys = qs('#vssh-mobile-keys');
	if (mobileKeys) mobileKeys.hidden = !tab || tab.kind !== 'ssh';

	if (tab?.kind === 'file') {
		requestAnimationFrame(() => tab.fileTextareaEl?.focus());
	} else if (tab?.kind === 'ssh') {
		requestAnimationFrame(() => {
			try { tab.fitAddon?.fit(); } catch { /* ignore */ }
			tab.term?.focus();
		});
	}

	if (tab && state.vssh.sftpVisible) {
		qs('#sftp-session-label').textContent = `— ${tab.sessionTitle || tab.title}`;
		if (!prev || prev.sessionId !== tab.sessionId) {
			void loadSftpDir(getCurrentSftpPath(tab.sessionId));
		}
	}
	persistVsshSessionState();
}

async function saveRemoteFileTab(tab) {
	if (!tab || tab.kind !== 'file') return true;
	if (tab.fileTextareaEl) {
		tab.content = tab.fileTextareaEl.value;
	}
	try {
		if (tab.isLocalHost) {
			await bridgeApi('/api/local-fs/write-text', {
				method: 'POST',
				body: { path: tab.remotePath, content: tab.content }
			});
		} else if (tab.isLocalWsl) {
			await bridgeApi('/api/fs/write-text', {
				method: 'POST',
				body: { target: tab.wslTarget, path: tab.remotePath, content: tab.content }
			});
		} else if (tab.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(tab.sessionId);
			await bridgeApi('/api/ssh/sftp/write-text', {
				method: 'POST',
				body: { session, path: tab.remotePath, content: tab.content }
			});
		} else {
			await api('/api/vssh/sftp/write-text', {
				method: 'POST',
				body: { sessionId: tab.sessionId, path: tab.remotePath, content: tab.content }
			});
		}
		tab.savedContent = tab.content;
		tab.dirty = false;
		if (tab.fileDirtyEl) tab.fileDirtyEl.hidden = true;
		updateVsshPaneTabBars();
		toast(`저장했습니다: ${tab.title}`);
		if (tab.isLocalHost && state.vssh.sftpVisible && isLocalSftpPaneShown()) {
			void loadLocalFsDir(state.vssh.localPath, { silent: true });
		} else {
			const ctx = getActiveSftpSession();
			if (state.vssh.sftpVisible && ctx?.sessionId === tab.sessionId) {
				void loadSftpDir(getCurrentSftpPath(tab.sessionId));
			}
		}
		return true;
	} catch (err) {
		toast(`파일 저장 실패: ${err.message}`);
		return false;
	}
}

async function closeSshTab(tabId) {
	const idx = state.vssh.tabs.findIndex(t => t.tabId === tabId);
	if (idx === -1) return;
	const tab = state.vssh.tabs[idx];

	if (tab.kind === 'file') {
		if (tab.fileTextareaEl) {
			tab.content = tab.fileTextareaEl.value;
			tab.dirty = tab.content !== tab.savedContent;
		}
		if (tab.dirty) {
			const savePromptMessage = tab.isLocalHost
				? `“${tab.title}” 파일의 수정 내용을 로컬 PC(${tab.remotePath})에 저장할까요?`
				: `“${tab.title}” 파일의 수정 내용을 원격 서버(${tab.remotePath})에 업로드하여 저장할까요?`;
			const choice = await openThreeWayModal({
				title: '변경 내용 저장',
				message: savePromptMessage,
				primaryLabel: '저장 후 닫기',
				secondaryLabel: '저장 안 함',
				cancelLabel: '취소'
			});
			if (choice === 'cancel') return;
			if (choice === 'primary') {
				const ok = await saveRemoteFileTab(tab);
				if (!ok) return;
			}
		}
	}

	const currentIdx = state.vssh.tabs.findIndex(t => t.tabId === tabId);
	if (currentIdx === -1) return;
	state.vssh.tabs.splice(currentIdx, 1);
	state.vssh.broadcastTabIds.delete(tabId);
	if (tab.kind === 'ssh') {
		try {
			if (tab.ws?.readyState === 1) {
				tab.ws.send(JSON.stringify({ type: 'close' }));
			}
			tab.ws?.close();
		} catch { /* ignore */ }
		if (tab.isLocalWsl && state.localBridge.token) {
			void bridgeApi('/api/wsl/close', { method: 'POST', body: { terminalId: tabId } }).catch(() => undefined);
		} else if (tab.useLocalBridge && state.localBridge.token) {
			void bridgeApi('/api/ssh/close', { method: 'POST', body: { terminalId: tabId } }).catch(() => undefined);
		} else if (!tab.isLocalWsl && !tab.useLocalBridge) {
			void api(`/api/vssh/terminals/${encodeURIComponent(tabId)}`, { method: 'DELETE' }).catch(() => undefined);
		}
		try { tab.term?.dispose(); } catch { /* ignore */ }
	}
	const removed = removeTabFromLayout(state.vssh.layout, tabId);
	state.vssh.layout = removed.root;
	state.vssh.activePaneId = removed.nextActivePaneId;
	state.vssh.activeTabId = removed.nextActiveTabId;
	renderVsshWorkspace();
	if (removed.nextActiveTabId) {
		activateSshTab(removed.nextActiveTabId, removed.nextActivePaneId);
	} else {
		setSftpPanelVisible(false);
	}
	persistVsshSessionState();
}

function buildSshTabContextMenuItems(tab, pane) {
	if (tab.kind === 'file') {
		const items = [
			{ label: tab.isLocalHost ? '로컬 PC에 저장' : '서버에 저장', shortcut: 'Ctrl+S', onClick: () => void saveRemoteFileTab(tab) }
		];
		if (pane.tabIds.length > 1) {
			items.push(
				'divider',
				{ label: '오른쪽으로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'right') },
				{ label: '아래로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'bottom') }
			);
		}
		items.push('divider', { label: '닫기', onClick: () => void closeSshTab(tab.tabId) });
		return items;
	}

	const sshIds = getAllSshTerminalTabIds();
	const isBroadcast = state.vssh.broadcastTabIds.has(tab.tabId);
	const allBroadcast = sshIds.length > 0 && sshIds.every(id => state.vssh.broadcastTabIds.has(id));
	const anyBroadcast = state.vssh.broadcastTabIds.size > 0;

	const items = [
		{ label: '현재 탭 활성화', shortcut: 'Shift+클릭', disabled: isBroadcast, onClick: () => enableBroadcastForTab(tab.tabId) },
		{ label: '현재 탭 비활성화', shortcut: 'Shift+클릭', disabled: !isBroadcast, onClick: () => disableBroadcastForTab(tab.tabId) },
		'divider',
		{ label: '전체 활성화', disabled: allBroadcast, onClick: () => enableBroadcastForAllTabs() },
		{ label: '전체 비활성화', disabled: !anyBroadcast, onClick: () => disableBroadcastForAllTabs() }
	];
	if (pane.tabIds.length > 1) {
		items.push(
			'divider',
			{ label: '오른쪽으로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'right') },
			{ label: '아래로 분할', onClick: () => splitVsshPaneWithTab(tab.tabId, pane.id, 'bottom') }
		);
	}
	items.push(
		'divider',
		{ label: '다시 연결', onClick: () => openSshSocketForTab(tab, { reconnect: true }) },
		'divider',
		{ label: '닫기', onClick: () => void closeSshTab(tab.tabId) }
	);
	return items;
}

function buildSshTabStripContextMenuItems(pane) {
	const sshIds = getAllSshTerminalTabIds();
	const activeTab = getVsshTabById(pane.activeTabId);
	const allBroadcast = sshIds.length > 0 && sshIds.every(id => state.vssh.broadcastTabIds.has(id));
	const anyBroadcast = state.vssh.broadcastTabIds.size > 0;
	const items = [];
	if (activeTab?.kind === 'ssh') {
		const isBroadcast = state.vssh.broadcastTabIds.has(activeTab.tabId);
		items.push(
			{ label: '현재 탭 활성화', shortcut: 'Shift+클릭', disabled: isBroadcast, onClick: () => enableBroadcastForTab(activeTab.tabId) },
			{ label: '현재 탭 비활성화', shortcut: 'Shift+클릭', disabled: !isBroadcast, onClick: () => disableBroadcastForTab(activeTab.tabId) },
			'divider'
		);
	}
	items.push(
		{ label: '전체 활성화', disabled: !sshIds.length || allBroadcast, onClick: () => enableBroadcastForAllTabs() },
		{ label: '전체 비활성화', disabled: !anyBroadcast, onClick: () => disableBroadcastForAllTabs() }
	);
	return items;
}

function clearVsshTabDragIndicators() {
	const root = qs('#vssh-panes-root');
	if (!root) return;
	qsa('.term-tab.drop-before, .term-tab.drop-after', root).forEach(el => {
		el.classList.remove('drop-before', 'drop-after');
	});
	qsa('.tab-strip.drop-end', root).forEach(el => el.classList.remove('drop-end'));
	qsa('.vssh-drop-preview', root).forEach(el => { el.hidden = true; el.removeAttribute('data-zone'); });
}

function reorderOrMoveVsshTab(tabId, targetPaneId, targetIndex) {
	const res = reorderOrMoveTab(state.vssh.layout, tabId, targetPaneId, targetIndex);
	if (!res.changed) return;
	state.vssh.layout = res.root;
	state.vssh.activePaneId = res.paneId;
	state.vssh.activeTabId = tabId;
	renderVsshWorkspace();
	activateSshTab(tabId, res.paneId);
}

function splitVsshPaneWithTab(tabId, targetPaneId, position) {
	const res = splitPaneWithTab(state.vssh.layout, tabId, targetPaneId, position);
	if (!res.changed) return;
	state.vssh.layout = res.root;
	state.vssh.activePaneId = res.paneId;
	state.vssh.activeTabId = tabId;
	renderVsshWorkspace();
	activateSshTab(tabId, res.paneId);
}

const DROP_ZONE_LABELS = {
	left: '왼쪽으로 분할',
	right: '오른쪽으로 분할',
	top: '위로 분할',
	bottom: '아래로 분할',
	center: '이 영역으로 이동'
};

function populatePaneTabStrip(pane, paneEl, topRightPaneId, sharedLayoutControls = null) {
	const strip = qs(':scope > .vssh-pane-tabs-bar > .tab-strip', paneEl);
	const actions = qs(':scope > .vssh-pane-tabs-bar > .editor-tab-actions', paneEl);
	if (!strip || !actions) return;

	strip.replaceChildren();
	for (const tabId of pane.tabIds) {
		const tab = getVsshTabById(tabId);
		if (!tab) continue;
		const isActive = tab.tabId === pane.activeTabId;
		const isBroadcast = tab.kind === 'ssh' && state.vssh.broadcastTabIds.has(tab.tabId);

		const el = document.createElement('div');
		el.className = 'term-tab' + (isActive ? ' active' : '') + (isBroadcast ? ' broadcast-active' : '');
		el.dataset.tabId = tab.tabId;
		el.draggable = true;
		el.title = tab.kind === 'ssh'
			? (isBroadcast ? `${tab.title} — 동시 입력 활성화됨 (Shift+클릭으로 해제, 드래그하여 순서 변경/분할)` : `${tab.title} (Shift+클릭으로 동시 입력 활성화, 드래그하여 순서 변경/분할)`)
			: `${tab.title} (드래그하여 순서 변경/분할)`;

		if (isBroadcast) {
			const dot = document.createElement('span');
			dot.className = 'broadcast-dot';
			el.append(dot);
		}
		const iconEl = document.createElement('span');
		iconEl.className = 'tree-icon';
		iconEl.innerHTML = tab.kind === 'file' ? SVG_ICONS.file : SVG_ICONS.terminal;
		const label = document.createElement('span');
		label.textContent = tab.title;
		el.append(iconEl, label);
		if (tab.kind === 'file' && tab.dirty) {
			const dot = document.createElement('span');
			dot.className = 'tab-dirty';
			dot.textContent = '●';
			el.append(dot);
		}
		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'close-x';
		closeBtn.textContent = '×';
		closeBtn.addEventListener('click', e => { e.stopPropagation(); void closeSshTab(tab.tabId); });
		el.append(closeBtn);

		el.addEventListener('mousedown', e => {
			if (e.shiftKey) e.preventDefault();
		});
		el.addEventListener('click', e => {
			if (e.shiftKey && tab.kind === 'ssh') {
				e.preventDefault();
				e.stopPropagation();
				handleShiftClickBroadcastTab(tab.tabId, pane.id);
				return;
			}
			activateSshTab(tab.tabId, pane.id);
		});
		el.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, buildSshTabContextMenuItems(tab, pane));
		});
		el.addEventListener('dragstart', e => {
			state.vssh.draggingTabId = tab.tabId;
			el.classList.add('dragging');
			qs('#vssh-panes-root')?.classList.add('tab-dragging');
			if (e.dataTransfer) {
				e.dataTransfer.effectAllowed = 'move';
				e.dataTransfer.setData('application/x-vssh-tab', tab.tabId);
				e.dataTransfer.setData('text/plain', tab.title);
			}
		});
		el.addEventListener('dragend', () => {
			state.vssh.draggingTabId = null;
			el.classList.remove('dragging');
			qs('#vssh-panes-root')?.classList.remove('tab-dragging');
			clearVsshTabDragIndicators();
		});
		el.addEventListener('dragover', e => {
			const draggedId = state.vssh.draggingTabId;
			if (!draggedId) return;
			e.preventDefault();
			e.stopPropagation();
			if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
			clearVsshTabDragIndicators();
			if (draggedId === tab.tabId) return;
			const rect = el.getBoundingClientRect();
			const before = (e.clientX - rect.left) < rect.width / 2;
			el.classList.add(before ? 'drop-before' : 'drop-after');
		});
		el.addEventListener('drop', e => {
			const draggedId = state.vssh.draggingTabId;
			if (!draggedId) return;
			e.preventDefault();
			e.stopPropagation();
			const rect = el.getBoundingClientRect();
			const before = (e.clientX - rect.left) < rect.width / 2;
			const idx = pane.tabIds.indexOf(tab.tabId) + (before ? 0 : 1);
			state.vssh.draggingTabId = null;
			qs('#vssh-panes-root')?.classList.remove('tab-dragging');
			clearVsshTabDragIndicators();
			reorderOrMoveVsshTab(draggedId, pane.id, idx);
		});
		strip.append(el);
	}

	// Update pane focused & broadcast frame states
	const activeTab = getVsshTabById(pane.activeTabId);
	paneEl.classList.toggle('focused', pane.id === state.vssh.activePaneId);
	paneEl.classList.toggle('broadcast-pane', Boolean(activeTab && activeTab.kind === 'ssh' && state.vssh.broadcastTabIds.has(activeTab.tabId)));

	// Broadcast count pill & layout controls on the top-rightmost pane
	const existingBadge = qs('.broadcast-badge', actions);
	existingBadge?.remove();
	if (pane.id === topRightPaneId) {
		if (state.vssh.broadcastTabIds.size > 0) {
			const badge = document.createElement('button');
			badge.type = 'button';
			badge.className = 'broadcast-badge';
			badge.title = '동시 입력 활성화됨 — 클릭하여 전체 비활성화';
			badge.innerHTML = `<span class="broadcast-dot"></span><span>동시 입력 ${state.vssh.broadcastTabIds.size}</span>`;
			badge.addEventListener('click', e => {
				e.stopPropagation();
				disableBroadcastForAllTabs();
			});
			actions.prepend(badge);
		}
		const layoutControls = sharedLayoutControls || qs('#vssh-layout-controls');
		if (layoutControls && layoutControls.parentElement !== actions) {
			actions.append(layoutControls);
		}
	}
}

function updateVsshPaneTabBars() {
	const panes = getAllPanes(state.vssh.layout);
	const topRight = getTopRightPane(state.vssh.layout);
	const root = qs('#vssh-panes-root');
	const layoutControls = qs('#vssh-layout-controls');
	for (const pane of panes) {
		const paneEl = qs(`.vssh-pane[data-pane-id="${CSS.escape(pane.id)}"]`, root);
		if (paneEl) populatePaneTabStrip(pane, paneEl, topRight?.id || null, layoutControls);
	}
}

function renderSshTabs() {
	updateVsshPaneTabBars();
}

function attachPaneSplitter(splitterEl, splitNode, containerEl, slotA, slotB) {
	const isHorizontal = splitNode.direction === 'horizontal';
	let pointerId = null;

	splitterEl.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		splitterEl.classList.add('dragging');
		splitterEl.setPointerCapture(pointerId);
	});
	splitterEl.addEventListener('pointermove', e => {
		if (pointerId !== e.pointerId) return;
		const rect = containerEl.getBoundingClientRect();
		const total = isHorizontal ? rect.width : rect.height;
		if (total <= 0) return;
		const offset = isHorizontal ? (e.clientX - rect.left) : (e.clientY - rect.top);
		const pctA = Math.max(15, Math.min(85, (offset / total) * 100));
		const pctB = 100 - pctA;
		splitNode.sizes = [pctA, pctB];
		slotA.style.flex = `${pctA} 1 0`;
		slotB.style.flex = `${pctB} 1 0`;
		fitActiveSshTerminal();
	});
	const done = e => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitterEl.classList.remove('dragging');
		if (splitterEl.hasPointerCapture(e.pointerId)) splitterEl.releasePointerCapture(e.pointerId);
		persistVsshSessionState();
		fitActiveSshTerminal();
	};
	splitterEl.addEventListener('pointerup', done);
	splitterEl.addEventListener('pointercancel', done);
	splitterEl.addEventListener('dblclick', () => {
		splitNode.sizes = [50, 50];
		slotA.style.flex = '50 1 0';
		slotB.style.flex = '50 1 0';
		persistVsshSessionState();
		fitActiveSshTerminal();
	});
}

function renderVsshPaneElement(pane, topRightPaneId, sharedLayoutControls) {
	const paneEl = document.createElement('div');
	paneEl.className = 'vssh-pane';
	paneEl.dataset.paneId = pane.id;

	const header = document.createElement('div');
	header.className = 'vssh-pane-tabs-bar';
	const strip = document.createElement('div');
	strip.className = 'tab-strip';
	strip.dataset.paneTabs = pane.id;
	strip.addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.term-tab')) return;
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, buildSshTabStripContextMenuItems(pane));
	});
	strip.addEventListener('dragover', e => {
		if (!state.vssh.draggingTabId) return;
		if (e.target instanceof Element && e.target.closest('.term-tab')) return;
		e.preventDefault();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		clearVsshTabDragIndicators();
		strip.classList.add('drop-end');
	});
	strip.addEventListener('drop', e => {
		const draggedId = state.vssh.draggingTabId;
		if (!draggedId) return;
		if (e.target instanceof Element && e.target.closest('.term-tab')) return;
		e.preventDefault();
		e.stopPropagation();
		state.vssh.draggingTabId = null;
		qs('#vssh-panes-root')?.classList.remove('tab-dragging');
		clearVsshTabDragIndicators();
		reorderOrMoveVsshTab(draggedId, pane.id, pane.tabIds.length);
	});
	const actions = document.createElement('div');
	actions.className = 'editor-tab-actions';
	header.append(strip, actions);

	const body = document.createElement('div');
	body.className = 'vssh-pane-body';
	body.dataset.paneBody = pane.id;
	body.addEventListener('mousedown', () => {
		if (state.vssh.activePaneId !== pane.id) {
			focusVsshPane(pane.id);
		}
	});
	// OS file drop directly onto an SSH terminal pane -> upload & paste path (great for AI CLI images)
	body.addEventListener('dragover', e => {
		if (state.vssh.draggingTabId) return;
		if (!e.dataTransfer?.types?.includes('Files')) return;
		const activeTab = getVsshTabById(pane.activeTabId);
		if (!activeTab || activeTab.kind !== 'ssh') return;
		e.preventDefault();
		e.stopPropagation();
		body.classList.add('file-drop-active');
	});
	body.addEventListener('dragleave', e => {
		if (e.target === body || !body.contains(e.relatedTarget)) {
			body.classList.remove('file-drop-active');
		}
	});
	body.addEventListener('drop', e => {
		body.classList.remove('file-drop-active');
		if (state.vssh.draggingTabId) return;
		if (!e.dataTransfer?.files?.length) return;
		const activeTab = getVsshTabById(pane.activeTabId);
		if (!activeTab || activeTab.kind !== 'ssh') return;
		e.preventDefault();
		e.stopPropagation();
		focusVsshPane(pane.id);
		void pasteDroppedFilesIntoTerminalTab(activeTab, e.dataTransfer.files);
	});

	// Tab drag-to-split overlay layer (pointer-events active ONLY while dragging a tab)
	const dropLayer = document.createElement('div');
	dropLayer.className = 'vssh-drop-layer';
	const preview = document.createElement('div');
	preview.className = 'vssh-drop-preview';
	preview.hidden = true;
	dropLayer.append(preview);

	let activeDropZone = null;
	dropLayer.addEventListener('dragover', e => {
		const draggedId = state.vssh.draggingTabId;
		if (!draggedId) return;
		e.preventDefault();
		e.stopPropagation();
		if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
		const sourcePane = findPaneContainingTab(state.vssh.layout, draggedId);
		const rect = dropLayer.getBoundingClientRect();
		const relX = rect.width ? (e.clientX - rect.left) / rect.width : 0.5;
		const relY = rect.height ? (e.clientY - rect.top) / rect.height : 0.5;
		const zone = computeDropZone(relX, relY);
		if (sourcePane && sourcePane.id === pane.id && sourcePane.tabIds.length <= 1) {
			activeDropZone = null;
			preview.hidden = true;
			return;
		}
		if (zone === 'center' && sourcePane && sourcePane.id === pane.id) {
			activeDropZone = null;
			preview.hidden = true;
			return;
		}
		activeDropZone = zone;
		preview.dataset.zone = zone;
		preview.textContent = DROP_ZONE_LABELS[zone] || '';
		preview.hidden = false;
	});
	dropLayer.addEventListener('dragleave', () => {
		activeDropZone = null;
		preview.hidden = true;
	});
	dropLayer.addEventListener('drop', e => {
		const draggedId = state.vssh.draggingTabId;
		const zone = activeDropZone;
		activeDropZone = null;
		preview.hidden = true;
		if (!draggedId || !zone) return;
		e.preventDefault();
		e.stopPropagation();
		state.vssh.draggingTabId = null;
		qs('#vssh-panes-root')?.classList.remove('tab-dragging');
		clearVsshTabDragIndicators();
		if (zone === 'center') {
			reorderOrMoveVsshTab(draggedId, pane.id, pane.tabIds.length);
		} else {
			splitVsshPaneWithTab(draggedId, pane.id, zone);
		}
	});

	body.append(dropLayer);
	paneEl.append(header, body);
	populatePaneTabStrip(pane, paneEl, topRightPaneId, sharedLayoutControls);
	mountActiveTabInPaneElement(pane, paneEl);
	return paneEl;
}

function renderVsshLayoutNode(node, topRightPaneId, sharedLayoutControls) {
	if (!node) return document.createDocumentFragment();
	if (node.type === 'pane') {
		return renderVsshPaneElement(node, topRightPaneId, sharedLayoutControls);
	}
	const container = document.createElement('div');
	container.className = `vssh-split-container ${node.direction}`;
	const [sizeA, sizeB] = node.sizes || [50, 50];

	const slotA = document.createElement('div');
	slotA.className = 'vssh-split-slot';
	slotA.style.flex = `${sizeA} 1 0`;
	slotA.append(renderVsshLayoutNode(node.children[0], topRightPaneId, sharedLayoutControls));

	const splitter = document.createElement('div');
	splitter.className = node.direction === 'horizontal' ? 'pane-splitter-v' : 'pane-splitter-h';
	splitter.setAttribute('role', 'separator');
	splitter.setAttribute('aria-orientation', node.direction === 'horizontal' ? 'vertical' : 'horizontal');
	splitter.title = '드래그해 분할 비율 조절 (더블클릭 초기화)';

	const slotB = document.createElement('div');
	slotB.className = 'vssh-split-slot';
	slotB.style.flex = `${sizeB} 1 0`;
	slotB.append(renderVsshLayoutNode(node.children[1], topRightPaneId, sharedLayoutControls));

	attachPaneSplitter(splitter, node, container, slotA, slotB);
	container.append(slotA, splitter, slotB);
	return container;
}

function renderVsshWorkspace() {
	const rootEl = qs('#vssh-panes-root');
	const emptyEl = qs('#vssh-empty');
	const emptyBar = qs('#vssh-empty-tabs-bar');
	const layoutControls = qs('#vssh-layout-controls');
	const mobileKeys = qs('#vssh-mobile-keys');

	if (!state.vssh.layout || !state.vssh.tabs.length) {
		if (layoutControls && emptyBar) {
			qs('.editor-tab-actions', emptyBar)?.append(layoutControls);
		}
		rootEl.replaceChildren();
		rootEl.hidden = true;
		emptyEl.hidden = false;
		if (emptyBar) emptyBar.hidden = false;
		if (mobileKeys) mobileKeys.hidden = true;
		return;
	}

	emptyEl.hidden = true;
	if (emptyBar) emptyBar.hidden = true;
	rootEl.hidden = false;

	const topRight = getTopRightPane(state.vssh.layout);
	const treeEl = renderVsshLayoutNode(state.vssh.layout, topRight?.id || null, layoutControls);
	rootEl.replaceChildren(treeEl);

	const activeTab = getVsshTabById(state.vssh.activeTabId);
	if (mobileKeys) mobileKeys.hidden = !activeTab || activeTab.kind !== 'ssh';
	fitActiveSshTerminal();
}

async function loadSftpDir(remotePath, options = {}) {
	const ctx = getActiveSftpSession();
	if (!ctx) return;
	const listEl = qs('#sftp-list');
	if (!options.silent) {
		listEl.innerHTML = '<p class="muted pad-sm">불러오는 중...</p>';
	}
	try {
		let data;
		if (ctx.isLocalWsl) {
			data = await bridgeApi(`/api/fs/list?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(remotePath || '.')}`);
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			data = await bridgeApi('/api/ssh/sftp/list', { method: 'POST', body: { session, path: remotePath || '.' } });
		} else {
			data = await api(`/api/vssh/sftp/list?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remotePath || '.')}`);
		}
		state.vssh.sftpPathBySession.set(ctx.sessionId, data.path);
		persistVsshSessionState();
		qs('#sftp-path').value = data.path;
		state.vssh.sftpEntries = data.entries || [];
		if (options.selectPath) {
			state.vssh.sftpSelectedPaths = new Set([options.selectPath]);
			state.vssh.sftpLastSelectedPath = options.selectPath;
		} else {
			// Retain only paths still present
			const valid = new Set(state.vssh.sftpEntries.map(e => e.path));
			for (const p of [...state.vssh.sftpSelectedPaths]) {
				if (!valid.has(p)) state.vssh.sftpSelectedPaths.delete(p);
			}
		}
		if (options.renamePath) {
			state.vssh.sftpRenamingPath = options.renamePath;
		}
		renderSftpEntries();
		if (options.selectPath) {
			const row = qs(`.sftp-row[data-path="${CSS.escape(options.selectPath)}"]`, listEl);
			row?.scrollIntoView({ block: 'nearest' });
		}
	} catch (err) {
		listEl.innerHTML = `<p class="form-error pad-sm">${err.message}</p>`;
	}
}

function getSortedVisibleSftpEntries() {
	const visible = state.vssh.sftpShowHidden
		? [...state.vssh.sftpEntries]
		: state.vssh.sftpEntries.filter(e => !e.name.startsWith('.'));
	const { by, direction } = state.vssh.sftpSort;
	const dir = direction === 'desc' ? -1 : 1;
	visible.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		if (by === 'size') return (a.size - b.size) * dir;
		if (by === 'mtime') return ((a.mtime || 0) - (b.mtime || 0)) * dir;
		if (by === 'mode') return a.mode.localeCompare(b.mode) * dir;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }) * dir;
	});
	return visible;
}

function joinPosixPath(dir, name) {
	return dir === '/' ? `/${name}` : `${dir.replace(/\/+$/, '')}/${name}`;
}

function parentPosixPath(path) {
	if (!path || path === '/') return '/';
	const clean = path.replace(/\/+$/, '');
	const idx = clean.lastIndexOf('/');
	return idx <= 0 ? '/' : clean.slice(0, idx);
}

async function uploadFilesToRemoteDir(ctx, targetDir, fileList) {
	const files = Array.from(fileList || []);
	if (!files.length) return;
	for (const file of files) {
		const buf = await file.arrayBuffer();
		const dest = joinPosixPath(targetDir, file.name);
		let res;
		if (ctx.isLocalWsl) {
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/fs/upload?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(dest)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: buf
			});
		} else if (ctx.useLocalBridge) {
			await prepareLocalBridgeSshSession(ctx.sessionId);
			const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
			res = await fetch(`${base}/api/ssh/sftp/upload?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(dest)}`, {
				method: 'POST',
				headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
				body: buf
			});
		} else {
			res = await fetch(`/api/vssh/sftp/upload?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(dest)}`, {
				method: 'POST',
				credentials: 'include',
				body: buf
			});
		}
		if (!res.ok) {
			const err = await res.json().catch(() => ({ error: `업로드 실패 (${res.status})` }));
			throw new Error(err.error || '업로드 실패');
		}
	}
	toast(`${files.length}개 파일 업로드를 완료했습니다.`);
	await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
}

async function moveSftpEntriesToDir(ctx, sourcePaths, targetDir) {
	let moved = 0;
	for (const oldPath of sourcePaths) {
		const name = oldPath.slice(oldPath.lastIndexOf('/') + 1);
		const newPath = joinPosixPath(targetDir, name);
		if (oldPath === newPath || newPath.startsWith(`${oldPath}/`)) continue;
		if (ctx.isLocalWsl) {
			await bridgeApi('/api/fs/rename', { method: 'POST', body: { target: ctx.wslTarget, oldPath, newPath } });
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			await bridgeApi('/api/ssh/sftp/rename', { method: 'POST', body: { session, oldPath, newPath } });
		} else {
			await api('/api/vssh/sftp/rename', { method: 'POST', body: { sessionId: ctx.sessionId, oldPath, newPath } });
		}
		moved++;
	}
	if (moved > 0) {
		state.vssh.sftpSelectedPaths.clear();
		toast(`${moved}개 항목을 이동했습니다.`);
		await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
	}
}

function beginSftpInlineRename(entry) {
	state.vssh.sftpSelectedPaths = new Set([entry.path]);
	state.vssh.sftpLastSelectedPath = entry.path;
	state.vssh.sftpRenamingPath = entry.path;
	renderSftpEntries();
}

function renderSftpEntries() {
	const ctx = getActiveSftpSession();
	const listEl = qs('#sftp-list');
	listEl.replaceChildren();
	if (!ctx) return;

	const currentDir = getCurrentSftpPath(ctx.sessionId);
	const visible = getSortedVisibleSftpEntries();

	// Windows Explorer-style ".." parent folder row (double-click up & drop target to move to parent)
	if (currentDir && currentDir !== '/' && currentDir !== '.') {
		const parentDir = parentPosixPath(currentDir);
		const upRow = document.createElement('div');
		upRow.className = 'sftp-row';
		upRow.innerHTML = `<div class="sftp-name"><span class="tree-icon">${SVG_ICONS.folder}</span><span>..</span></div><span class="muted"></span><span class="muted"></span><span class="muted"></span>`;
		upRow.addEventListener('dblclick', () => void loadSftpDir(parentDir));
		upRow.addEventListener('dragover', e => {
			if (state.vssh.sftpDraggingPaths.length || state.vssh.localDraggingPaths.length || e.dataTransfer?.types?.includes('Files')) {
				e.preventDefault();
				upRow.classList.add('drop-target');
			}
		});
		upRow.addEventListener('dragleave', () => upRow.classList.remove('drop-target'));
		upRow.addEventListener('drop', async e => {
			upRow.classList.remove('drop-target');
			e.preventDefault();
			e.stopPropagation();
			try {
				if (state.vssh.localDraggingPaths.length) {
					const localPaths = [...state.vssh.localDraggingPaths];
					state.vssh.localDraggingPaths = [];
					await uploadLocalPathsToRemoteDir(ctx, localPaths, parentDir);
				} else if (e.dataTransfer?.files?.length) {
					await uploadFilesToRemoteDir(ctx, parentDir, e.dataTransfer.files);
				} else if (state.vssh.sftpDraggingPaths.length) {
					const paths = [...state.vssh.sftpDraggingPaths];
					state.vssh.sftpDraggingPaths = [];
					await moveSftpEntriesToDir(ctx, paths, parentDir);
				}
			} catch (err) {
				toast(err.message);
			}
		});
		listEl.append(upRow);
	}

	for (let i = 0; i < visible.length; i++) {
		const entry = visible[i];
		const isSelected = state.vssh.sftpSelectedPaths.has(entry.path);
		const isRenaming = state.vssh.sftpRenamingPath === entry.path;

		const row = document.createElement('div');
		row.className = 'sftp-row' + (isSelected ? ' selected' : '');
		row.dataset.path = entry.path;
		row.draggable = !isRenaming;

		const nameEl = document.createElement('div');
		nameEl.className = 'sftp-name';
		const iconSpan = document.createElement('span');
		iconSpan.className = 'tree-icon';
		iconSpan.innerHTML = entry.isDirectory ? SVG_ICONS.folder : SVG_ICONS.file;
		nameEl.append(iconSpan);

		if (isRenaming) {
			const input = document.createElement('input');
			input.type = 'text';
			input.className = 'sftp-inline-input';
			input.value = entry.name;
			let finished = false;
			const commit = async save => {
				if (finished) return;
				finished = true;
				const next = input.value.trim();
				state.vssh.sftpRenamingPath = null;
				if (!save || !next || next === entry.name) {
					renderSftpEntries();
					qs('#sftp-list').focus();
					return;
				}
				if (/[\\/]/.test(next) || next === '.' || next === '..') {
					toast('유효하지 않은 이름입니다.');
					renderSftpEntries();
					return;
				}
				const newPath = joinPosixPath(parentPosixPath(entry.path), next);
				try {
					if (ctx.isLocalWsl) {
						await bridgeApi('/api/fs/rename', { method: 'POST', body: { target: ctx.wslTarget, oldPath: entry.path, newPath } });
					} else if (ctx.useLocalBridge) {
						const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
						await bridgeApi('/api/ssh/sftp/rename', { method: 'POST', body: { session, oldPath: entry.path, newPath } });
					} else {
						await api('/api/vssh/sftp/rename', { method: 'POST', body: { sessionId: ctx.sessionId, oldPath: entry.path, newPath } });
					}
					await loadSftpDir(currentDir, { selectPath: newPath, silent: true });
				} catch (err) {
					toast(err.message);
					renderSftpEntries();
				}
				qs('#sftp-list').focus();
			};
			input.addEventListener('click', e => e.stopPropagation());
			input.addEventListener('dblclick', e => e.stopPropagation());
			input.addEventListener('keydown', e => {
				e.stopPropagation();
				if (e.key === 'Enter') { e.preventDefault(); void commit(true); }
				else if (e.key === 'Escape') { e.preventDefault(); void commit(false); }
			});
			input.addEventListener('blur', () => void commit(true));
			nameEl.append(input);
			requestAnimationFrame(() => {
				input.focus();
				const dotIdx = !entry.isDirectory ? entry.name.lastIndexOf('.') : -1;
				if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
				else input.select();
			});
		} else {
			const labelSpan = document.createElement('span');
			labelSpan.className = 'sftp-name-text';
			labelSpan.textContent = entry.name;
			labelSpan.title = entry.name;
			nameEl.append(labelSpan);
		}

		const sizeText = entry.isDirectory ? '-' : formatSize(entry.size);
		const sizeEl = document.createElement('span');
		sizeEl.className = 'muted';
		sizeEl.textContent = sizeText;
		sizeEl.title = sizeText;

		const modeEl = document.createElement('span');
		modeEl.className = 'muted';
		modeEl.textContent = entry.mode;
		modeEl.title = entry.mode;

		const timeText = entry.mtime ? new Date(entry.mtime).toLocaleString('ko-KR') : '';
		const timeEl = document.createElement('span');
		timeEl.className = 'muted';
		timeEl.textContent = timeText;
		timeEl.title = timeText;

		row.append(nameEl, sizeEl, modeEl, timeEl);

		if (!isRenaming) {
			row.addEventListener('click', e => {
				if (e.shiftKey && state.vssh.sftpLastSelectedPath) {
					const lastIdx = visible.findIndex(v => v.path === state.vssh.sftpLastSelectedPath);
					if (lastIdx !== -1) {
						const [from, to] = lastIdx < i ? [lastIdx, i] : [i, lastIdx];
						if (!(e.ctrlKey || e.metaKey)) state.vssh.sftpSelectedPaths.clear();
						for (let k = from; k <= to; k++) state.vssh.sftpSelectedPaths.add(visible[k].path);
					}
				} else if (e.ctrlKey || e.metaKey) {
					if (state.vssh.sftpSelectedPaths.has(entry.path)) state.vssh.sftpSelectedPaths.delete(entry.path);
					else state.vssh.sftpSelectedPaths.add(entry.path);
					state.vssh.sftpLastSelectedPath = entry.path;
				} else {
					state.vssh.sftpSelectedPaths = new Set([entry.path]);
					state.vssh.sftpLastSelectedPath = entry.path;
				}
				renderSftpEntries();
				qs('#sftp-list').focus();
			});
			row.addEventListener('dblclick', () => {
				if (entry.isDirectory) void loadSftpDir(entry.path);
				else void openRemoteFileInMainPanel(ctx, entry);
			});
			row.addEventListener('dragstart', e => {
				const selected = state.vssh.sftpSelectedPaths.has(entry.path)
					? [...state.vssh.sftpSelectedPaths]
					: [entry.path];
				state.vssh.sftpDraggingPaths = selected;
				e.dataTransfer?.setData('text/plain', selected.join('\n'));
				if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
			});
			row.addEventListener('dragend', () => {
				state.vssh.sftpDraggingPaths = [];
			});
			if (entry.isDirectory) {
				row.addEventListener('dragover', e => {
					const hasInternal = state.vssh.sftpDraggingPaths.length > 0 && !state.vssh.sftpDraggingPaths.includes(entry.path);
					const hasLocal = state.vssh.localDraggingPaths.length > 0;
					const hasExternal = e.dataTransfer?.types?.includes('Files');
					if (hasInternal || hasLocal || hasExternal) {
						e.preventDefault();
						e.stopPropagation();
						row.classList.add('drop-target');
					}
				});
				row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
				row.addEventListener('drop', async e => {
					row.classList.remove('drop-target');
					e.preventDefault();
					e.stopPropagation();
					try {
						if (state.vssh.localDraggingPaths.length) {
							const localPaths = [...state.vssh.localDraggingPaths];
							state.vssh.localDraggingPaths = [];
							await uploadLocalPathsToRemoteDir(ctx, localPaths, entry.path);
						} else if (e.dataTransfer?.files?.length) {
							await uploadFilesToRemoteDir(ctx, entry.path, e.dataTransfer.files);
						} else if (state.vssh.sftpDraggingPaths.length) {
							const paths = [...state.vssh.sftpDraggingPaths];
							state.vssh.sftpDraggingPaths = [];
							await moveSftpEntriesToDir(ctx, paths, entry.path);
						}
					} catch (err) {
						toast(err.message);
					}
				});
			}
			row.addEventListener('contextmenu', e => {
				e.preventDefault();
				e.stopPropagation();
				if (!state.vssh.sftpSelectedPaths.has(entry.path)) {
					state.vssh.sftpSelectedPaths = new Set([entry.path]);
					state.vssh.sftpLastSelectedPath = entry.path;
					renderSftpEntries();
				}
				const selectedEntries = visible.filter(v => state.vssh.sftpSelectedPaths.has(v.path));
				const multi = selectedEntries.length > 1;
				const menuItems = [];
				if (!multi) {
					if (entry.isDirectory) {
						menuItems.push({ label: '열기', onClick: () => void loadSftpDir(entry.path) });
					} else {
						menuItems.push(
							{ label: '편집기로 열기', onClick: () => void openRemoteFileInMainPanel(ctx, entry) },
							{
								label: '다운로드',
								onClick: () => {
									if (ctx.isLocalWsl) {
										const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
										void downloadViaFetch(
											`${base}/api/fs/download?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(entry.path)}`,
											entry.name,
											{ 'X-Htools-Agent-Token': state.localBridge.token || '' }
										);
									} else if (ctx.useLocalBridge) {
										void prepareLocalBridgeSshSession(ctx.sessionId).then(({ session }) => {
											const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
											return downloadViaFetch(
												`${base}/api/ssh/sftp/download`,
												entry.name,
												{ 'Content-Type': 'application/json', 'X-Htools-Agent-Token': state.localBridge.token || '' },
												{ method: 'POST', body: JSON.stringify({ session, path: entry.path }) }
											);
										}).catch(err => toast(err.message));
									} else {
										void downloadViaFetch(
											`/api/vssh/sftp/download?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(entry.path)}`,
											entry.name
										);
									}
								}
							}
						);
					}
					menuItems.push('divider');
				}
				if (isLocalSftpPaneShown()) {
					menuItems.push(
						{
							label: multi ? `선택한 ${selectedEntries.length}개 로컬로 다운로드` : '로컬 패널로 다운로드',
							onClick: () => void downloadRemotePathsToLocalDir(ctx, selectedEntries.map(x => x.path), state.vssh.localPath)
						},
						'divider'
					);
				}
				menuItems.push({ label: '새 폴더', onClick: () => void createSftpFolderInline() });
				if (!multi) {
					menuItems.push({ label: '이름 바꾸기', shortcut: 'F2', onClick: () => beginSftpInlineRename(entry) });
				}
				menuItems.push(
					{ label: multi ? `선택한 ${selectedEntries.length}개 삭제` : '삭제', shortcut: 'Del', danger: true, onClick: () => void deleteSftpEntries(selectedEntries) },
					'divider',
					{ label: '새로고침', shortcut: 'F5', onClick: () => void loadSftpDir(currentDir) }
				);
				showContextMenu(e.clientX, e.clientY, menuItems);
			});
		}
		listEl.append(row);
	}
	if (!visible.length && (!currentDir || currentDir === '/' || currentDir === '.')) {
		listEl.innerHTML = '<p class="muted pad-sm">빈 디렉터리입니다.</p>';
	}
}

function initSftpColumnResizers() {
	const wrap = qs('#sftp-table-wrap');
	if (!wrap) return;
	const defaults = { name: 'minmax(140px, 1fr)', size: '86px', mode: '74px', mtime: '154px' };
	const mins = { name: 88, size: 48, mode: 52, mtime: 80 };
	const saved = loadLocalJson('htools.sftp.colWidths', {});
	for (const key of Object.keys(defaults)) {
		if (Number.isFinite(saved[key]) && saved[key] >= mins[key]) {
			wrap.style.setProperty(`--sftp-col-${key}`, `${Math.round(saved[key])}px`);
		}
	}

	qsa('[data-sftp-resize]').forEach(handle => {
		const key = handle.dataset.sftpResize;
		let startX = 0;
		let startW = 100;
		let pointerId = null;

		handle.addEventListener('click', e => e.stopPropagation());
		handle.addEventListener('pointerdown', e => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			const head = handle.parentElement;
			if (!head) return;
			pointerId = e.pointerId;
			startX = e.clientX;
			startW = head.getBoundingClientRect().width;
			handle.classList.add('dragging');
			handle.setPointerCapture(pointerId);
		});
		handle.addEventListener('pointermove', e => {
			if (pointerId !== e.pointerId) return;
			const nextW = Math.round(Math.min(2000, Math.max(mins[key], startW + (e.clientX - startX))));
			wrap.style.setProperty(`--sftp-col-${key}`, `${nextW}px`);
			saved[key] = nextW;
			localStorage.setItem('htools.sftp.colWidths', JSON.stringify(saved));
		});
		const done = e => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			handle.classList.remove('dragging');
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
		};
		handle.addEventListener('pointerup', done);
		handle.addEventListener('pointercancel', done);
		handle.addEventListener('dblclick', e => {
			e.stopPropagation();
			wrap.style.setProperty(`--sftp-col-${key}`, defaults[key]);
			delete saved[key];
			localStorage.setItem('htools.sftp.colWidths', JSON.stringify(saved));
		});
	});
}

/**
 * Windows Explorer-style inline new folder: immediately creates "새 폴더" (or "새 폴더 (2)"),
 * refreshes list, selects it, and opens inline rename right inside the panel.
 */
async function createSftpFolderInline() {
	const ctx = getActiveSftpSession();
	if (!ctx) return;
	const currentDir = getCurrentSftpPath(ctx.sessionId);
	const existing = new Set(state.vssh.sftpEntries.map(e => e.name));
	let candidate = '새 폴더';
	let n = 2;
	while (existing.has(candidate)) {
		candidate = `새 폴더 (${n++})`;
	}
	const createdPath = joinPosixPath(currentDir === '.' ? '/' : currentDir, candidate);
	try {
		if (ctx.isLocalWsl) {
			await bridgeApi('/api/fs/mkdir', { method: 'POST', body: { target: ctx.wslTarget, path: createdPath } });
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			await bridgeApi('/api/ssh/sftp/mkdir', { method: 'POST', body: { session, path: createdPath } });
		} else {
			await api('/api/vssh/sftp/mkdir', { method: 'POST', body: { sessionId: ctx.sessionId, path: createdPath } });
		}
		await loadSftpDir(currentDir, { selectPath: createdPath, renamePath: createdPath, silent: true });
	} catch (err) {
		toast(err.message);
	}
}

async function deleteSftpEntries(entries) {
	const ctx = getActiveSftpSession();
	if (!ctx || !entries.length) return;
	const message = entries.length === 1
		? `“${entries[0].name}” 항목을 삭제할까요?`
		: `선택한 ${entries.length}개 항목을 삭제할까요?`;
	const ok = await openConfirmModal({ title: '삭제', message, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	for (const entry of entries) {
		if (ctx.isLocalWsl) {
			await bridgeApi('/api/fs/delete', { method: 'POST', body: { target: ctx.wslTarget, path: entry.path } });
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			await bridgeApi('/api/ssh/sftp/delete', { method: 'POST', body: { session, path: entry.path, isDirectory: entry.isDirectory } });
		} else {
			await api('/api/vssh/sftp/delete', { method: 'POST', body: { sessionId: ctx.sessionId, path: entry.path, isDirectory: entry.isDirectory } });
		}
	}
	state.vssh.sftpSelectedPaths.clear();
	await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
}

/**
 * Opens a remote SFTP / local WSL file as an editor tab inside the VSsh main panel (NOT a modal).
 * Closing with unsaved edits asks whether to save & upload back.
 */
async function openRemoteFileInMainPanel(ctx, entry) {
	const existing = state.vssh.tabs.find(t => t.kind === 'file' && t.sessionId === ctx.sessionId && t.remotePath === entry.path);
	if (existing) {
		activateSshTab(existing.tabId);
		return;
	}
	try {
		let content = '';
		if (ctx.isLocalWsl) {
			({ content } = await bridgeApi(`/api/fs/read-text?target=${encodeURIComponent(ctx.wslTarget)}&path=${encodeURIComponent(entry.path)}`));
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			({ content } = await bridgeApi('/api/ssh/sftp/read-text', { method: 'POST', body: { session, path: entry.path } }));
		} else {
			({ content } = await api(`/api/vssh/sftp/read-text?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(entry.path)}`));
		}
		const tabId = `file-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const tab = {
			tabId,
			kind: 'file',
			isLocalWsl: Boolean(ctx.isLocalWsl),
			useLocalBridge: Boolean(ctx.useLocalBridge),
			wslTarget: ctx.wslTarget || null,
			sessionId: ctx.sessionId,
			sessionTitle: ctx.sessionTitle,
			title: entry.name,
			remotePath: entry.path,
			savedContent: content,
			content,
			dirty: false,
			fileStageEl: null,
			fileTextareaEl: null,
			fileDirtyEl: null
		};
		createRemoteFileStageElement(tab);
		state.vssh.tabs.push(tab);
		const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
		state.vssh.layout = added.root;
		state.vssh.activePaneId = added.paneId;
		renderVsshWorkspace();
		activateSshTab(tabId, added.paneId);
	} catch (err) {
		toast(err.message);
	}
}

// ── Local PC File Explorer (Left Pane of SFTP Dual Panel via 127.0.0.1 Agent) ─
function isLocalSftpPaneShown() {
	const pane = qs('#sftp-local-pane');
	return Boolean(pane && !pane.hidden && state.localBridge.token);
}

function joinHostPath(dir, name, isWindows) {
	const sep = isWindows ? '\\' : '/';
	const trimmed = String(dir || '').replace(/[\\/]+$/, '');
	if (!trimmed) return isWindows ? `${name}` : `/${name}`;
	return `${trimmed}${sep}${name}`;
}

function basenameHostPath(fullPath) {
	const clean = String(fullPath || '').replace(/[\\/]+$/, '');
	const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
	return idx === -1 ? clean : clean.slice(idx + 1);
}

function syncLocalSftpPaneVisibility(loadIfShown = false) {
	const pane = qs('#sftp-local-pane');
	const splitter = qs('#sftp-dual-splitter');
	const toggleBtn = qs('#sftp-toggle-local');
	const hasBridge = Boolean(state.localBridge.token);
	const canShow = hasBridge && state.vssh.localPaneVisible && window.innerWidth > 768;
	if (pane) pane.hidden = !canShow;
	if (splitter) splitter.hidden = !canShow;
	if (toggleBtn) {
		toggleBtn.classList.toggle('active', canShow);
		toggleBtn.title = hasBridge
			? (canShow ? '내 PC 로컬 탐색기 숨기기' : '내 PC 로컬 탐색기 표시')
			: '내 PC 로컬 탐색기 (로컬 브리지 연결 필요)';
	}
	if (canShow && loadIfShown) {
		void loadLocalFsDir(state.vssh.localPath || '.');
	}
}

function getSortedVisibleLocalEntries() {
	const visible = state.vssh.sftpShowHidden
		? [...state.vssh.localEntries]
		: state.vssh.localEntries.filter(e => !e.name.startsWith('.'));
	const { by, direction } = state.vssh.localSort;
	const dir = direction === 'desc' ? -1 : 1;
	visible.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		if (by === 'size') return (a.size - b.size) * dir;
		if (by === 'mtime') return ((a.mtime || 0) - (b.mtime || 0)) * dir;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }) * dir;
	});
	return visible;
}

async function loadLocalFsDir(rawPath, options = {}) {
	if (!state.localBridge.token) return;
	const listEl = qs('#local-fs-list');
	if (!listEl) return;
	if (!options.silent) {
		listEl.innerHTML = '<p class="muted pad-sm">불러오는 중...</p>';
	}
	try {
		const data = await bridgeApi(`/api/local-fs/list?path=${encodeURIComponent(rawPath || '.')}`);
		state.vssh.localPath = data.path;
		state.vssh.localParentPath = data.parentPath || null;
		state.vssh.localIsWindows = Boolean(data.isWindows);
		state.vssh.localEntries = data.entries || [];
		qs('#local-fs-path').value = data.path;

		if (options.selectPath) {
			state.vssh.localSelectedPaths = new Set([options.selectPath]);
			state.vssh.localLastSelectedPath = options.selectPath;
		} else {
			const valid = new Set(state.vssh.localEntries.map(e => e.path));
			for (const p of [...state.vssh.localSelectedPaths]) {
				if (!valid.has(p)) state.vssh.localSelectedPaths.delete(p);
			}
		}
		if (options.renamePath) {
			state.vssh.localRenamingPath = options.renamePath;
		}
		renderLocalFsEntries();
		if (options.selectPath) {
			const row = qs(`.sftp-row[data-path="${CSS.escape(options.selectPath)}"]`, listEl);
			row?.scrollIntoView({ block: 'nearest' });
		}
	} catch (err) {
		listEl.innerHTML = `<p class="form-error pad-sm">${err.message}</p>`;
	}
}

function beginLocalFsInlineRename(entry) {
	state.vssh.localSelectedPaths = new Set([entry.path]);
	state.vssh.localLastSelectedPath = entry.path;
	state.vssh.localRenamingPath = entry.path;
	renderLocalFsEntries();
}

async function createLocalFsFolderInline() {
	if (!state.localBridge.token) return;
	const existing = new Set(state.vssh.localEntries.map(e => e.name));
	let candidate = '새 폴더';
	let n = 2;
	while (existing.has(candidate)) {
		candidate = `새 폴더 (${n++})`;
	}
	const createdPath = joinHostPath(state.vssh.localPath, candidate, state.vssh.localIsWindows);
	try {
		const res = await bridgeApi('/api/local-fs/mkdir', { method: 'POST', body: { path: createdPath } });
		const actual = res.path || createdPath;
		await loadLocalFsDir(state.vssh.localPath, { selectPath: actual, renamePath: actual, silent: true });
	} catch (err) {
		toast(err.message);
	}
}

async function deleteLocalFsEntries(entries) {
	if (!state.localBridge.token || !entries.length) return;
	const message = entries.length === 1
		? `내 PC의 “${entries[0].name}” 항목을 삭제할까요?`
		: `내 PC의 선택한 ${entries.length}개 항목을 삭제할까요?`;
	const ok = await openConfirmModal({ title: '로컬 파일 삭제', message, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	for (const entry of entries) {
		await bridgeApi('/api/local-fs/delete', { method: 'POST', body: { path: entry.path } });
	}
	state.vssh.localSelectedPaths.clear();
	await loadLocalFsDir(state.vssh.localPath);
}

async function moveLocalFsEntriesToDir(sourcePaths, targetDir) {
	let moved = 0;
	for (const oldPath of sourcePaths) {
		const name = basenameHostPath(oldPath);
		const newPath = joinHostPath(targetDir, name, state.vssh.localIsWindows);
		if (oldPath === newPath) continue;
		await bridgeApi('/api/local-fs/rename', { method: 'POST', body: { oldPath, newPath } });
		moved++;
	}
	if (moved > 0) {
		state.vssh.localSelectedPaths.clear();
		toast(`로컬에서 ${moved}개 항목을 이동했습니다.`);
		await loadLocalFsDir(state.vssh.localPath);
	}
}

async function openLocalFileInMainPanel(entry) {
	const existing = state.vssh.tabs.find(t => t.kind === 'file' && t.isLocalHost && t.remotePath === entry.path);
	if (existing) {
		activateSshTab(existing.tabId);
		return;
	}
	try {
		const { content } = await bridgeApi(`/api/local-fs/read-text?path=${encodeURIComponent(entry.path)}`);
		const tabId = `localfile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
		const tab = {
			tabId,
			kind: 'file',
			isLocalHost: true,
			sessionId: 'local-host',
			sessionTitle: '내 PC',
			title: entry.name,
			remotePath: entry.path,
			savedContent: content,
			content,
			dirty: false,
			fileStageEl: null,
			fileTextareaEl: null,
			fileDirtyEl: null
		};
		createRemoteFileStageElement(tab);
		state.vssh.tabs.push(tab);
		const added = addTabToPane(state.vssh.layout, state.vssh.activePaneId, tabId);
		state.vssh.layout = added.root;
		state.vssh.activePaneId = added.paneId;
		renderVsshWorkspace();
		activateSshTab(tabId, added.paneId);
	} catch (err) {
		toast(err.message);
	}
}

async function uploadLocalEntryToServerSshRecursive(ctx, localEntry, remoteDir) {
	const remoteDest = joinPosixPath(remoteDir, localEntry.name);
	if (!localEntry.isDirectory) {
		const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
		const dlRes = await fetch(`${base}/api/local-fs/download?path=${encodeURIComponent(localEntry.path)}`, {
			headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' }
		});
		if (!dlRes.ok) throw new Error(`로컬 파일 읽기 실패 (${dlRes.status})`);
		const buf = await dlRes.arrayBuffer();
		const upRes = await fetch(`/api/vssh/sftp/upload?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remoteDest)}`, {
			method: 'POST',
			credentials: 'include',
			body: buf
		});
		if (!upRes.ok) {
			const err = await upRes.json().catch(() => ({ error: `업로드 실패 (${upRes.status})` }));
			throw new Error(err.error || '업로드 실패');
		}
		return 1;
	}
	await api('/api/vssh/sftp/mkdir', { method: 'POST', body: { sessionId: ctx.sessionId, path: remoteDest } }).catch(() => undefined);
	const listing = await bridgeApi(`/api/local-fs/list?path=${encodeURIComponent(localEntry.path)}`);
	let count = 0;
	for (const child of listing.entries || []) {
		count += await uploadLocalEntryToServerSshRecursive(ctx, child, remoteDest);
	}
	return Math.max(1, count);
}

async function uploadLocalPathsToRemoteDir(ctx, localPaths, remoteDir) {
	if (!ctx || !localPaths.length) return;
	toast(`${localPaths.length}개 항목을 원격으로 업로드 중...`);
	try {
		if (ctx.isLocalWsl) {
			for (const localPath of localPaths) {
				await bridgeApi('/api/local-fs/transfer-to-wsl', {
					method: 'POST',
					body: { localPath, wslTarget: ctx.wslTarget, remoteDir }
				});
			}
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			for (const localPath of localPaths) {
				await bridgeApi('/api/local-fs/transfer-to-ssh', {
					method: 'POST',
					body: { localPath, session, remoteDir }
				});
			}
		} else {
			const entryMap = new Map(state.vssh.localEntries.map(e => [e.path, e]));
			for (const localPath of localPaths) {
				const entry = entryMap.get(localPath) || { path: localPath, name: basenameHostPath(localPath), isDirectory: false };
				await uploadLocalEntryToServerSshRecursive(ctx, entry, remoteDir);
			}
		}
		toast(`${localPaths.length}개 항목을 원격(${remoteDir})에 업로드했습니다.`);
		await loadSftpDir(getCurrentSftpPath(ctx.sessionId));
	} catch (err) {
		toast(`업로드 실패: ${err.message}`);
	}
}

async function downloadServerSshEntryToLocalRecursive(ctx, remoteEntry, localDir) {
	const localDest = joinHostPath(localDir, remoteEntry.name, state.vssh.localIsWindows);
	if (!remoteEntry.isDirectory) {
		const dlRes = await fetch(`/api/vssh/sftp/download?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remoteEntry.path)}`, {
			credentials: 'include'
		});
		if (!dlRes.ok) throw new Error(`원격 파일 다운로드 실패 (${dlRes.status})`);
		const buf = await dlRes.arrayBuffer();
		const base = (state.localBridge.url || 'http://127.0.0.1:3081').replace(/\/+$/, '');
		const upRes = await fetch(`${base}/api/local-fs/upload?path=${encodeURIComponent(localDest)}`, {
			method: 'POST',
			headers: { 'X-Htools-Agent-Token': state.localBridge.token || '' },
			body: buf
		});
		if (!upRes.ok) {
			const err = await upRes.json().catch(() => ({ error: `로컬 저장 실패 (${upRes.status})` }));
			throw new Error(err.error || '로컬 저장 실패');
		}
		return 1;
	}
	await bridgeApi('/api/local-fs/mkdir', { method: 'POST', body: { path: localDest } });
	const listing = await api(`/api/vssh/sftp/list?sessionId=${encodeURIComponent(ctx.sessionId)}&path=${encodeURIComponent(remoteEntry.path)}`);
	let count = 0;
	for (const child of listing.entries || []) {
		count += await downloadServerSshEntryToLocalRecursive(ctx, child, localDest);
	}
	return Math.max(1, count);
}

async function downloadRemotePathsToLocalDir(ctx, remotePaths, localDir) {
	if (!ctx || !remotePaths.length || !state.localBridge.token) return;
	toast(`${remotePaths.length}개 항목을 로컬로 다운로드 중...`);
	try {
		if (ctx.isLocalWsl) {
			for (const remotePath of remotePaths) {
				await bridgeApi('/api/local-fs/transfer-from-wsl', {
					method: 'POST',
					body: { wslTarget: ctx.wslTarget, remotePath, localDir }
				});
			}
		} else if (ctx.useLocalBridge) {
			const { session } = await prepareLocalBridgeSshSession(ctx.sessionId);
			for (const remotePath of remotePaths) {
				await bridgeApi('/api/local-fs/transfer-from-ssh', {
					method: 'POST',
					body: { session, remotePath, localDir }
				});
			}
		} else {
			const entryMap = new Map(state.vssh.sftpEntries.map(e => [e.path, e]));
			for (const remotePath of remotePaths) {
				const entry = entryMap.get(remotePath) || { path: remotePath, name: remotePath.split('/').pop() || 'file', isDirectory: false };
				await downloadServerSshEntryToLocalRecursive(ctx, entry, localDir);
			}
		}
		toast(`${remotePaths.length}개 항목을 로컬(${localDir})에 다운로드했습니다.`);
		await loadLocalFsDir(state.vssh.localPath);
	} catch (err) {
		toast(`다운로드 실패: ${err.message}`);
	}
}

function renderLocalFsEntries() {
	const listEl = qs('#local-fs-list');
	if (!listEl) return;
	listEl.replaceChildren();
	const currentDir = state.vssh.localPath;
	const parentDir = state.vssh.localParentPath;
	const visible = getSortedVisibleLocalEntries();

	if (parentDir) {
		const upRow = document.createElement('div');
		upRow.className = 'sftp-row';
		upRow.innerHTML = `<div class="sftp-name"><span class="tree-icon">${SVG_ICONS.folder}</span><span>..</span></div><span class="muted"></span><span class="muted"></span>`;
		upRow.addEventListener('dblclick', () => void loadLocalFsDir(parentDir));
		upRow.addEventListener('dragover', e => {
			if (state.vssh.localDraggingPaths.length || state.vssh.sftpDraggingPaths.length) {
				e.preventDefault();
				upRow.classList.add('drop-target');
			}
		});
		upRow.addEventListener('dragleave', () => upRow.classList.remove('drop-target'));
		upRow.addEventListener('drop', async e => {
			upRow.classList.remove('drop-target');
			e.preventDefault();
			e.stopPropagation();
			try {
				if (state.vssh.sftpDraggingPaths.length) {
					const ctx = getActiveSftpSession();
					const paths = [...state.vssh.sftpDraggingPaths];
					state.vssh.sftpDraggingPaths = [];
					await downloadRemotePathsToLocalDir(ctx, paths, parentDir);
				} else if (state.vssh.localDraggingPaths.length) {
					const paths = [...state.vssh.localDraggingPaths];
					state.vssh.localDraggingPaths = [];
					await moveLocalFsEntriesToDir(paths, parentDir);
				}
			} catch (err) {
				toast(err.message);
			}
		});
		listEl.append(upRow);
	}

	for (let i = 0; i < visible.length; i++) {
		const entry = visible[i];
		const isSelected = state.vssh.localSelectedPaths.has(entry.path);
		const isRenaming = state.vssh.localRenamingPath === entry.path;

		const row = document.createElement('div');
		row.className = 'sftp-row' + (isSelected ? ' selected' : '');
		row.dataset.path = entry.path;
		row.draggable = !isRenaming;

		const nameEl = document.createElement('div');
		nameEl.className = 'sftp-name';
		const iconSpan = document.createElement('span');
		iconSpan.className = 'tree-icon';
		iconSpan.innerHTML = entry.isDirectory ? SVG_ICONS.folder : SVG_ICONS.file;
		nameEl.append(iconSpan);

		if (isRenaming) {
			const input = document.createElement('input');
			input.type = 'text';
			input.className = 'sftp-inline-input';
			input.value = entry.name;
			let finished = false;
			const commit = async save => {
				if (finished) return;
				finished = true;
				const next = input.value.trim();
				state.vssh.localRenamingPath = null;
				if (!save || !next || next === entry.name) {
					renderLocalFsEntries();
					qs('#local-fs-list').focus();
					return;
				}
				if (/[\\/]/.test(next) || next === '.' || next === '..') {
					toast('유효하지 않은 이름입니다.');
					renderLocalFsEntries();
					return;
				}
				const newPath = joinHostPath(currentDir, next, state.vssh.localIsWindows);
				try {
					await bridgeApi('/api/local-fs/rename', { method: 'POST', body: { oldPath: entry.path, newPath } });
					await loadLocalFsDir(currentDir, { selectPath: newPath, silent: true });
				} catch (err) {
					toast(err.message);
					renderLocalFsEntries();
				}
				qs('#local-fs-list').focus();
			};
			input.addEventListener('click', e => e.stopPropagation());
			input.addEventListener('dblclick', e => e.stopPropagation());
			input.addEventListener('keydown', e => {
				e.stopPropagation();
				if (e.key === 'Enter') { e.preventDefault(); void commit(true); }
				else if (e.key === 'Escape') { e.preventDefault(); void commit(false); }
			});
			input.addEventListener('blur', () => void commit(true));
			nameEl.append(input);
			requestAnimationFrame(() => {
				input.focus();
				const dotIdx = !entry.isDirectory ? entry.name.lastIndexOf('.') : -1;
				if (dotIdx > 0) input.setSelectionRange(0, dotIdx);
				else input.select();
			});
		} else {
			const labelSpan = document.createElement('span');
			labelSpan.className = 'sftp-name-text';
			labelSpan.textContent = entry.name;
			labelSpan.title = entry.name;
			nameEl.append(labelSpan);
		}

		const sizeText = entry.isDirectory ? '-' : formatSize(entry.size);
		const sizeEl = document.createElement('span');
		sizeEl.className = 'muted';
		sizeEl.textContent = sizeText;
		sizeEl.title = sizeText;

		const timeText = entry.mtime ? new Date(entry.mtime).toLocaleString('ko-KR') : '';
		const timeEl = document.createElement('span');
		timeEl.className = 'muted';
		timeEl.textContent = timeText;
		timeEl.title = timeText;

		row.append(nameEl, sizeEl, timeEl);

		if (!isRenaming) {
			row.addEventListener('click', e => {
				if (e.shiftKey && state.vssh.localLastSelectedPath) {
					const lastIdx = visible.findIndex(v => v.path === state.vssh.localLastSelectedPath);
					if (lastIdx !== -1) {
						const [from, to] = lastIdx < i ? [lastIdx, i] : [i, lastIdx];
						if (!(e.ctrlKey || e.metaKey)) state.vssh.localSelectedPaths.clear();
						for (let k = from; k <= to; k++) state.vssh.localSelectedPaths.add(visible[k].path);
					}
				} else if (e.ctrlKey || e.metaKey) {
					if (state.vssh.localSelectedPaths.has(entry.path)) state.vssh.localSelectedPaths.delete(entry.path);
					else state.vssh.localSelectedPaths.add(entry.path);
					state.vssh.localLastSelectedPath = entry.path;
				} else {
					state.vssh.localSelectedPaths = new Set([entry.path]);
					state.vssh.localLastSelectedPath = entry.path;
				}
				renderLocalFsEntries();
				qs('#local-fs-list').focus();
			});
			row.addEventListener('dblclick', () => {
				if (entry.isDirectory) void loadLocalFsDir(entry.path);
				else void openLocalFileInMainPanel(entry);
			});
			row.addEventListener('dragstart', e => {
				const selected = state.vssh.localSelectedPaths.has(entry.path)
					? [...state.vssh.localSelectedPaths]
					: [entry.path];
				state.vssh.localDraggingPaths = selected;
				e.dataTransfer?.setData('text/plain', selected.join('\n'));
				if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copyMove';
			});
			row.addEventListener('dragend', () => {
				state.vssh.localDraggingPaths = [];
			});
			if (entry.isDirectory) {
				row.addEventListener('dragover', e => {
					const hasInternal = state.vssh.localDraggingPaths.length > 0 && !state.vssh.localDraggingPaths.includes(entry.path);
					const hasRemote = state.vssh.sftpDraggingPaths.length > 0;
					if (hasInternal || hasRemote) {
						e.preventDefault();
						e.stopPropagation();
						row.classList.add('drop-target');
					}
				});
				row.addEventListener('dragleave', () => row.classList.remove('drop-target'));
				row.addEventListener('drop', async e => {
					row.classList.remove('drop-target');
					e.preventDefault();
					e.stopPropagation();
					try {
						if (state.vssh.sftpDraggingPaths.length) {
							const ctx = getActiveSftpSession();
							const paths = [...state.vssh.sftpDraggingPaths];
							state.vssh.sftpDraggingPaths = [];
							await downloadRemotePathsToLocalDir(ctx, paths, entry.path);
						} else if (state.vssh.localDraggingPaths.length) {
							const paths = [...state.vssh.localDraggingPaths];
							state.vssh.localDraggingPaths = [];
							await moveLocalFsEntriesToDir(paths, entry.path);
						}
					} catch (err) {
						toast(err.message);
					}
				});
			}
			row.addEventListener('contextmenu', e => {
				e.preventDefault();
				e.stopPropagation();
				if (!state.vssh.localSelectedPaths.has(entry.path)) {
					state.vssh.localSelectedPaths = new Set([entry.path]);
					state.vssh.localLastSelectedPath = entry.path;
					renderLocalFsEntries();
				}
				const selectedEntries = visible.filter(v => state.vssh.localSelectedPaths.has(v.path));
				const multi = selectedEntries.length > 1;
				const ctx = getActiveSftpSession();
				const menuItems = [];
				if (!multi) {
					if (entry.isDirectory) {
						menuItems.push({ label: '열기', onClick: () => void loadLocalFsDir(entry.path) });
					} else {
						menuItems.push({ label: '편집기로 열기', onClick: () => void openLocalFileInMainPanel(entry) });
					}
				}
				if (ctx) {
					menuItems.push({
						label: multi ? `선택한 ${selectedEntries.length}개 원격으로 업로드` : '원격으로 업로드',
						onClick: () => void uploadLocalPathsToRemoteDir(ctx, selectedEntries.map(x => x.path), getCurrentSftpPath(ctx.sessionId))
					});
				}
				menuItems.push(
					'divider',
					{ label: 'OS 파일 탐색기에서 열기', onClick: () => void bridgeApi('/api/local-fs/open-explorer', { method: 'POST', body: { path: entry.path, select: !entry.isDirectory } }).catch(err => toast(err.message)) },
					{ label: '새 폴더', onClick: () => void createLocalFsFolderInline() }
				);
				if (!multi) {
					menuItems.push({ label: '이름 바꾸기', shortcut: 'F2', onClick: () => beginLocalFsInlineRename(entry) });
				}
				menuItems.push(
					{ label: multi ? `선택한 ${selectedEntries.length}개 삭제` : '삭제', shortcut: 'Del', danger: true, onClick: () => void deleteLocalFsEntries(selectedEntries) },
					'divider',
					{ label: '새로고침', shortcut: 'F5', onClick: () => void loadLocalFsDir(currentDir) }
				);
				showContextMenu(e.clientX, e.clientY, menuItems);
			});
		}
		listEl.append(row);
	}
	if (!visible.length && !parentDir) {
		listEl.innerHTML = '<p class="muted pad-sm">빈 디렉터리입니다.</p>';
	}
}

function initLocalFsColumnResizers() {
	const wrap = qs('#local-fs-table-wrap');
	if (!wrap) return;
	const defaults = { name: 'minmax(140px, 1fr)', size: '86px', mtime: '154px' };
	const mins = { name: 88, size: 48, mtime: 80 };
	const saved = loadLocalJson('htools.localFs.colWidths', {});
	for (const key of Object.keys(defaults)) {
		if (Number.isFinite(saved[key]) && saved[key] >= mins[key]) {
			wrap.style.setProperty(`--local-col-${key}`, `${Math.round(saved[key])}px`);
		}
	}
	qsa('[data-local-resize]').forEach(handle => {
		const key = handle.dataset.localResize;
		let startX = 0;
		let startW = 100;
		let pointerId = null;
		handle.addEventListener('click', e => e.stopPropagation());
		handle.addEventListener('pointerdown', e => {
			if (e.button !== 0) return;
			e.preventDefault();
			e.stopPropagation();
			const head = handle.parentElement;
			if (!head) return;
			pointerId = e.pointerId;
			startX = e.clientX;
			startW = head.getBoundingClientRect().width;
			handle.classList.add('dragging');
			handle.setPointerCapture(pointerId);
		});
		handle.addEventListener('pointermove', e => {
			if (pointerId !== e.pointerId) return;
			const nextW = Math.round(Math.min(2000, Math.max(mins[key], startW + (e.clientX - startX))));
			wrap.style.setProperty(`--local-col-${key}`, `${nextW}px`);
			saved[key] = nextW;
			localStorage.setItem('htools.localFs.colWidths', JSON.stringify(saved));
		});
		const done = e => {
			if (pointerId !== e.pointerId) return;
			pointerId = null;
			handle.classList.remove('dragging');
			if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
		};
		handle.addEventListener('pointerup', done);
		handle.addEventListener('pointercancel', done);
		handle.addEventListener('dblclick', e => {
			e.stopPropagation();
			wrap.style.setProperty(`--local-col-${key}`, defaults[key]);
			delete saved[key];
			localStorage.setItem('htools.localFs.colWidths', JSON.stringify(saved));
		});
	});
}

function initSftpDualSplitter() {
	const splitter = qs('#sftp-dual-splitter');
	const container = qs('#sftp-dual-container');
	const localPane = qs('#sftp-local-pane');
	const remotePane = qs('#sftp-remote-pane');
	if (!splitter || !container || !localPane || !remotePane) return;
	const savedPct = Number(localStorage.getItem('htools.sftp.dualRatio'));
	if (Number.isFinite(savedPct) && savedPct >= 20 && savedPct <= 80) {
		localPane.style.flex = `${savedPct} 1 0`;
		remotePane.style.flex = `${100 - savedPct} 1 0`;
	}
	let pointerId = null;
	splitter.addEventListener('pointerdown', e => {
		if (e.button !== 0) return;
		e.preventDefault();
		pointerId = e.pointerId;
		splitter.classList.add('dragging');
		splitter.setPointerCapture(pointerId);
	});
	splitter.addEventListener('pointermove', e => {
		if (pointerId !== e.pointerId) return;
		const rect = container.getBoundingClientRect();
		if (rect.width <= 0) return;
		const pct = Math.max(20, Math.min(80, ((e.clientX - rect.left) / rect.width) * 100));
		localPane.style.flex = `${pct} 1 0`;
		remotePane.style.flex = `${100 - pct} 1 0`;
		localStorage.setItem('htools.sftp.dualRatio', String(Math.round(pct)));
	});
	const done = e => {
		if (pointerId !== e.pointerId) return;
		pointerId = null;
		splitter.classList.remove('dragging');
		if (splitter.hasPointerCapture(e.pointerId)) splitter.releasePointerCapture(e.pointerId);
	};
	splitter.addEventListener('pointerup', done);
	splitter.addEventListener('pointercancel', done);
	splitter.addEventListener('dblclick', () => {
		localPane.style.flex = '50 1 0';
		remotePane.style.flex = '50 1 0';
		localStorage.removeItem('htools.sftp.dualRatio');
	});
}

function formatSize(bytes) {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// ═══════════════════════════════════════════════════════════════════════════
// DBConn MODULE (Exact vs Hoon DBConn: Tree+Columns, History, Blob SQL Tabs, Grid)
// ═══════════════════════════════════════════════════════════════════════════
async function loadDbSqlFiles() {
	try {
		const data = await api('/api/dbconn/sql-files?includeContent=1');
		let files = data.files || [];
		if (!files.length) {
			const created = await api('/api/dbconn/sql-files', {
				method: 'POST',
				body: { title: 'SQL-1', sql: '', profileId: state.dbconn.profiles[0]?.id ?? null }
			});
			files = [created];
		}
		state.dbconn.sqlTabs = files.map(f => ({
			id: f.id,
			fileName: f.fileName,
			title: f.title,
			sql: f.sql ?? '',
			profileId: f.profileId ?? null,
			dirty: false
		}));
		const targetId = state.dbconn.sqlTabs.some(t => t.id === data.activeTabId)
			? data.activeTabId
			: state.dbconn.sqlTabs[0].id;
		state.dbconn.activeSqlTabId = targetId;
		const active = getActiveSqlTab();
		if (active) {
			qs('#db-sql').value = active.sql;
			syncDbConnectionSelector(active.profileId);
		}
		renderDbSqlTabs();
		renderDbHistory();
	} catch (err) {
		ensureInitialSqlTab();
		toast(`SQL 파일 불러오기 실패: ${err.message}`);
	}
}

function ensureInitialSqlTab() {
	if (!state.dbconn.sqlTabs.length) {
		const id = `sql-${Date.now()}`;
		state.dbconn.sqlTabs.push({ id, title: 'SQL-1', sql: '', profileId: null, dirty: false });
		state.dbconn.activeSqlTabId = id;
	}
	renderDbSqlTabs();
	renderDbHistory();
}

async function flushSaveSqlTab(tab, showToast = false) {
	if (!tab || !tab.id) return;
	if (sqlSaveTimer) {
		clearTimeout(sqlSaveTimer);
		sqlSaveTimer = null;
	}
	try {
		const saved = await api(`/api/dbconn/sql-files/${encodeURIComponent(tab.id)}`, {
			method: 'PUT',
			body: { sql: tab.sql, title: tab.title, profileId: tab.profileId ?? null }
		});
		tab.dirty = false;
		tab.fileName = saved.fileName || tab.fileName;
		renderDbSqlTabs();
		if (showToast) toast(`SQL 파일을 저장했습니다: ${tab.title}`);
	} catch (err) {
		if (showToast) toast(`SQL 저장 실패: ${err.message}`);
	}
}

function scheduleSaveSqlTab(tab) {
	if (!tab) return;
	tab.dirty = true;
	if (sqlSaveTimer) clearTimeout(sqlSaveTimer);
	sqlSaveTimer = setTimeout(() => {
		sqlSaveTimer = null;
		void flushSaveSqlTab(tab, false);
	}, 500);
}

async function addSqlTab(sql = '', profileId = null, explicitTitle = null) {
	const prev = getActiveSqlTab();
	if (prev) {
		prev.sql = qs('#db-sql').value;
		if (prev.dirty) await flushSaveSqlTab(prev, false);
	}
	const n = state.dbconn.sqlTabs.length + 1;
	const title = explicitTitle || `SQL-${n}`;
	const targetProfile = profileId ?? prev?.profileId ?? state.dbconn.profiles[0]?.id ?? null;
	try {
		const created = await api('/api/dbconn/sql-files', {
			method: 'POST',
			body: { title, sql, profileId: targetProfile }
		});
		const tab = {
			id: created.id,
			fileName: created.fileName,
			title: created.title,
			sql: created.sql ?? sql,
			profileId: created.profileId ?? targetProfile,
			dirty: false
		};
		state.dbconn.sqlTabs.push(tab);
		activateSqlTab(tab.id);
	} catch (err) {
		toast(`SQL 탭 생성 실패: ${err.message}`);
	}
}

function getActiveSqlTab() {
	return state.dbconn.sqlTabs.find(t => t.id === state.dbconn.activeSqlTabId) || state.dbconn.sqlTabs[0] || null;
}

function activateSqlTab(id) {
	const current = getActiveSqlTab();
	if (current && current.id !== id) {
		current.sql = qs('#db-sql').value;
		if (current.dirty) void flushSaveSqlTab(current, false);
	}
	state.dbconn.activeSqlTabId = id;
	const next = getActiveSqlTab();
	if (next) {
		qs('#db-sql').value = next.sql;
		syncDbConnectionSelector(next.profileId);
		void api('/api/dbconn/sql-files/active', { method: 'PUT', body: { activeTabId: next.id } }).catch(() => undefined);
	}
	renderDbSqlTabs();
}

async function renameSqlTab(tab) {
	if (!tab) return;
	const nextTitle = await openPromptModal({ title: 'SQL 탭 이름 바꾸기', label: '이름', value: tab.title, confirmLabel: '변경' });
	if (!nextTitle || nextTitle === tab.title) return;
	tab.title = nextTitle;
	await flushSaveSqlTab(tab, false);
	renderDbSqlTabs();
}

async function closeSqlTab(id) {
	const idx = state.dbconn.sqlTabs.findIndex(t => t.id === id);
	if (idx === -1) return;
	const tab = state.dbconn.sqlTabs[idx];
	if (tab.id === state.dbconn.activeSqlTabId) {
		tab.sql = qs('#db-sql').value;
	}
	if (state.dbconn.sqlTabs.length <= 1) {
		if (tab.sql.trim()) {
			const ok = await openConfirmModal({
				title: 'SQL 내용 비우기',
				message: `마지막 SQL 탭(“${tab.title}”)의 내용을 비우고 서버에 저장할까요?`,
				confirmLabel: '비우기',
				danger: true
			});
			if (!ok) return;
		}
		tab.sql = '';
		qs('#db-sql').value = '';
		await flushSaveSqlTab(tab, false);
		return;
	}
	if (tab.sql.trim()) {
		const ok = await openConfirmModal({
			title: 'SQL 파일 삭제',
			message: `“${tab.title}” 탭을 닫고 서버에 저장된 SQL 파일을 삭제할까요?`,
			confirmLabel: '닫고 삭제',
			danger: true
		});
		if (!ok) return;
	}
	await api(`/api/dbconn/sql-files/${encodeURIComponent(tab.id)}`, { method: 'DELETE' }).catch(() => undefined);
	state.dbconn.sqlTabs.splice(idx, 1);
	const next = state.dbconn.sqlTabs[idx] || state.dbconn.sqlTabs[idx - 1];
	activateSqlTab(next.id);
}

function renderDbSqlTabs() {
	const strip = qs('#db-sql-tabs');
	strip.replaceChildren();
	for (const tab of state.dbconn.sqlTabs) {
		const el = document.createElement('div');
		el.className = 'term-tab' + (tab.id === state.dbconn.activeSqlTabId ? ' active' : '');
		el.title = tab.fileName ? `${tab.title} (${tab.fileName})` : tab.title;
		const iconEl = document.createElement('span');
		iconEl.className = 'tree-icon';
		iconEl.innerHTML = SVG_ICONS.sql;
		const label = document.createElement('span');
		label.textContent = tab.title;
		el.append(iconEl, label);
		if (tab.dirty) {
			const dot = document.createElement('span');
			dot.className = 'tab-dirty';
			dot.textContent = '●';
			el.append(dot);
		}
		const closeBtn = document.createElement('button');
		closeBtn.type = 'button';
		closeBtn.className = 'close-x';
		closeBtn.textContent = '×';
		closeBtn.addEventListener('click', e => { e.stopPropagation(); void closeSqlTab(tab.id); });
		el.append(closeBtn);
		el.addEventListener('click', () => activateSqlTab(tab.id));
		el.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: '서버에 저장', shortcut: 'Ctrl+S', onClick: () => void flushSaveSqlTab(tab, true) },
				{ label: '이름 바꾸기', onClick: () => void renameSqlTab(tab) },
				{ label: '복제', onClick: () => void addSqlTab(tab.sql, tab.profileId, `${tab.title} 복사본`) },
				'divider',
				{ label: '닫기 (파일 삭제)', danger: true, onClick: () => void closeSqlTab(tab.id) }
			]);
		});
		strip.append(el);
	}
}

function dbDialectIconPath(profile, connected) {
	const dialect = ['mysql', 'mariadb', 'postgres', 'oracle'].includes(profile?.dialect) ? profile.dialect : 'postgres';
	const envSuffix = profile?.environment === 'production'
		? '-production'
		: (profile?.environment === 'staging' ? '-staging' : '');
	return `/icons/dialects/${dialect}-${connected ? 'on' : 'off'}${envSuffix}.svg`;
}

const DB_ROW_LIMIT_OPTIONS = [200, 1000, 5000, 10000];
let activeStatusbarPickerBtn = null;

function closeStatusbarPickerMenu() {
	const menu = qs('#statusbar-picker-menu');
	if (menu) {
		menu.hidden = true;
		menu.replaceChildren();
	}
	if (activeStatusbarPickerBtn) {
		activeStatusbarPickerBtn.setAttribute('aria-expanded', 'false');
		activeStatusbarPickerBtn = null;
	}
}

function openStatusbarPickerMenu(anchorBtn, headerText, items) {
	const menu = qs('#statusbar-picker-menu');
	if (!menu || !anchorBtn) return;
	if (activeStatusbarPickerBtn === anchorBtn && !menu.hidden) {
		closeStatusbarPickerMenu();
		return;
	}
	closeStatusbarPickerMenu();
	hideContextMenu();
	closeSqlAutocomplete();

	menu.replaceChildren();
	if (headerText) {
		const head = document.createElement('div');
		head.className = 'statusbar-picker-header';
		head.textContent = headerText;
		menu.append(head);
	}
	for (const item of items) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'statusbar-picker-item' + (item.selected ? ' selected' : '');
		const check = document.createElement('span');
		check.className = 'statusbar-picker-check';
		check.textContent = item.selected ? '✓' : '';
		btn.append(check);
		if (item.iconSrc) {
			const img = document.createElement('img');
			img.className = 'db-dialect-icon';
			img.src = item.iconSrc;
			img.alt = '';
			btn.append(img);
		}
		const nameEl = document.createElement('span');
		nameEl.className = 'statusbar-picker-name';
		nameEl.textContent = item.label;
		btn.append(nameEl);
		if (item.sub) {
			const subEl = document.createElement('span');
			subEl.className = 'statusbar-picker-sub';
			subEl.textContent = item.sub;
			btn.append(subEl);
		}
		btn.addEventListener('click', e => {
			e.stopPropagation();
			closeStatusbarPickerMenu();
			item.onSelect();
		});
		menu.append(btn);
	}

	menu.hidden = false;
	activeStatusbarPickerBtn = anchorBtn;
	anchorBtn.setAttribute('aria-expanded', 'true');

	const rect = anchorBtn.getBoundingClientRect();
	const menuW = Math.min(340, Math.max(180, menu.offsetWidth || 220));
	const left = Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 8));
	const bottom = Math.max(28, window.innerHeight - rect.top + 6);
	menu.style.left = `${Math.round(left)}px`;
	menu.style.bottom = `${Math.round(bottom)}px`;
	menu.style.top = 'auto';
}

const DB_SESSION_STORAGE_KEY = 'htools.db.sessionState';
let dbSessionRestored = false;
let pendingLocalDbRestoreIds = [];

function persistDbConnectionState() {
	try {
		const payload = {
			connectedIds: [...state.dbconn.connectedProfileIds],
			expandedIds: [...state.dbconn.expandedProfiles].filter(id => state.dbconn.connectedProfileIds.has(id)),
			activeProfileId: state.dbconn.activeProfileId || null
		};
		if (!payload.connectedIds.length) {
			sessionStorage.removeItem(DB_SESSION_STORAGE_KEY);
			return;
		}
		sessionStorage.setItem(DB_SESSION_STORAGE_KEY, JSON.stringify(payload));
	} catch { /* ignore storage errors */ }
}

function getActiveDbProfileId() {
	const id = state.dbconn.activeProfileId;
	return id && state.dbconn.connectedProfileIds.has(id) ? id : null;
}

function updateDbStatusbarIndicator(profile) {
	const btn = qs('#db-conn-picker-btn');
	const icon = qs('#statusbar-db-icon');
	const label = qs('#statusbar-db-label');
	if (!btn || !icon || !label) return;
	btn.classList.remove('env-production', 'env-staging');
	const isConnected = Boolean(profile && state.dbconn.connectedProfileIds.has(profile.id));
	if (!profile || !isConnected) {
		icon.hidden = true;
		label.textContent = state.dbconn.profiles.length ? 'DB: 연결 안 됨' : 'DB: 연결 없음';
		return;
	}
	icon.src = dbDialectIconPath(profile, true);
	icon.alt = profile.dialect || 'db';
	icon.hidden = false;
	const envPrefix = profile.environment === 'production' ? '[운영] ' : (profile.environment === 'staging' ? '[스테이징] ' : '');
	label.textContent = `${envPrefix}${profile.name}${profile.useLocalBridge ? ' [로컬]' : ''}${profile.readOnly ? ' [RO]' : ''}`;
	if (profile.environment === 'production') btn.classList.add('env-production');
	else if (profile.environment === 'staging') btn.classList.add('env-staging');
}

function syncDbRowsIndicator() {
	const rows = DB_ROW_LIMIT_OPTIONS.includes(state.dbconn.maxRows) ? state.dbconn.maxRows : 1000;
	state.dbconn.maxRows = rows;
	const label = qs('#statusbar-rows-label');
	if (label) label.textContent = `${rows.toLocaleString()}행`;
}

function syncDbConnectionSelector(selectedProfileId) {
	syncDbRowsIndicator();
	const connectedProfiles = state.dbconn.profiles.filter(p => state.dbconn.connectedProfileIds.has(p.id));
	if (!connectedProfiles.length) {
		state.dbconn.activeProfileId = null;
		qs('#db-run-stmt').disabled = true;
		qs('#db-run-all').disabled = true;
		qs('#db-explain-stmt').disabled = true;
		updateDbStatusbarIndicator(null);
		return;
	}
	const chosen = connectedProfiles.find(p => p.id === selectedProfileId)
		|| connectedProfiles.find(p => p.id === state.dbconn.activeProfileId)
		|| connectedProfiles[0];
	state.dbconn.activeProfileId = chosen?.id || null;
	const tab = getActiveSqlTab();
	if (tab && state.dbconn.activeProfileId) tab.profileId = state.dbconn.activeProfileId;
	const hasConn = Boolean(state.dbconn.activeProfileId);
	qs('#db-run-stmt').disabled = !hasConn;
	qs('#db-run-all').disabled = !hasConn;
	qs('#db-explain-stmt').disabled = !hasConn;
	updateDbStatusbarIndicator(chosen || null);
}

async function moveDbTreeItem(item, targetFolder = '') {
	if (!item) return;
	const dest = String(targetFolder || '').trim().replace(/^\/+|\/+$/g, '');
	if (dest && state.dbconn.collapsedFolders.has(dest)) {
		state.dbconn.collapsedFolders.delete(dest);
		localStorage.setItem('htools.db.collapsedFolders', JSON.stringify([...state.dbconn.collapsedFolders]));
	}
	if (item.type === 'profile') {
		const profile = state.dbconn.profiles.find(p => p.id === item.id);
		if (!profile || (profile.folder || '') === dest) return;
		try {
			await api(`/api/dbconn/profiles/${encodeURIComponent(item.id)}/move`, { method: 'POST', body: { folder: dest } });
			await loadDbProfiles();
			toast(`“${profile.name}” 연결을 ${dest || '최상위'}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
		return;
	}
	if (item.type === 'folder') {
		const src = String(item.folder || '').trim();
		if (!src) return;
		if (dest === src || dest.startsWith(`${src}/`)) {
			toast('폴더를 자기 자신이나 하위 폴더로 이동할 수 없습니다.');
			return;
		}
		try {
			await api('/api/dbconn/folders/move', { method: 'POST', body: { sourceFolder: src, targetParentFolder: dest } });
			await loadDbProfiles();
			toast(`“${src}” 폴더를 ${dest || '최상위'}(으)로 이동했습니다.`);
		} catch (err) {
			toast(err.message);
		}
	}
}

async function restorePendingLocalDbConnections() {
	if (!state.localBridge.token || !pendingLocalDbRestoreIds.length) return;
	const items = [...pendingLocalDbRestoreIds];
	pendingLocalDbRestoreIds = [];
	for (const entry of items) {
		const profile = state.dbconn.profiles.find(p => p.id === entry.id);
		if (!profile || state.dbconn.connectedProfileIds.has(profile.id)) continue;
		await connectDbProfile(profile, { expand: entry.expand, forceReload: false, silent: true, selectActive: entry.selectActive });
	}
}

async function restoreDbSessionConnections() {
	if (dbSessionRestored) return;
	dbSessionRestored = true;
	let saved = null;
	try {
		const raw = sessionStorage.getItem(DB_SESSION_STORAGE_KEY);
		if (raw) saved = JSON.parse(raw);
	} catch { /* ignore */ }
	if (!saved || !Array.isArray(saved.connectedIds) || !saved.connectedIds.length) return;

	const expandedSet = new Set(Array.isArray(saved.expandedIds) ? saved.expandedIds : []);
	for (const id of saved.connectedIds) {
		const profile = state.dbconn.profiles.find(p => p.id === id);
		if (!profile) continue;
		const expand = expandedSet.has(id);
		const selectActive = saved.activeProfileId === id || !saved.activeProfileId;
		if (profile.useLocalBridge && !state.localBridge.token) {
			pendingLocalDbRestoreIds.push({ id, expand, selectActive });
			continue;
		}
		await connectDbProfile(profile, { expand, forceReload: false, silent: true, selectActive });
	}
	if (saved.activeProfileId && state.dbconn.connectedProfileIds.has(saved.activeProfileId)) {
		syncDbConnectionSelector(saved.activeProfileId);
		renderDbProfiles();
	}
	persistDbConnectionState();
}

async function loadDbProfiles() {
	const data = await api('/api/dbconn/profiles');
	state.dbconn.folders = data.folders || [];
	state.dbconn.profiles = data.profiles || [];
	const validIds = new Set(state.dbconn.profiles.map(p => p.id));
	for (const id of [...state.dbconn.connectedProfileIds]) {
		if (!validIds.has(id)) {
			state.dbconn.connectedProfileIds.delete(id);
			state.dbconn.catalogs.delete(id);
			state.dbconn.expandedProfiles.delete(id);
		}
	}
	if (state.dbconn.selectedFolder && !state.dbconn.folders.includes(state.dbconn.selectedFolder)) {
		state.dbconn.selectedFolder = '';
	}
	const tab = getActiveSqlTab();
	syncDbConnectionSelector(tab?.profileId ?? state.dbconn.activeProfileId ?? null);
	renderDbProfiles();
	if (!dbSessionRestored) {
		void restoreDbSessionConnections();
	}
}

function renderDbProfiles() {
	const host = qs('#db-profiles');
	host.replaceChildren();
	state.dbconn.visibleObjectOrder = [];
	if (!state.dbconn.profiles.length && !state.dbconn.folders.length) {
		host.innerHTML = '<p class="muted pad-sm">등록된 데이터베이스 연결이 없습니다.</p>';
		return;
	}

	const q = (state.dbconn.search || '').trim().toLowerCase();
	const profileDirectMatches = p => !q || [p.name, p.host, p.database, p.dialect, p.folder]
		.filter(Boolean)
		.some(v => String(v).toLowerCase().includes(q));
	const catalogHasMatchingObject = p => {
		if (!q || !state.dbconn.connectedProfileIds.has(p.id)) return false;
		const catalog = state.dbconn.catalogs.get(p.id);
		if (!catalog) return false;
		for (const schema of catalog.schemas || []) {
			if (String(schema.name || '').toLowerCase().includes(q)) return true;
			const allObjs = [
				...(schema.tables || []),
				...(schema.views || []),
				...(schema.indexes || []),
				...(schema.sequences || []),
				...(schema.routines || []),
				...(schema.others || [])
			];
			if (allObjs.some(o => String(o.name || '').toLowerCase().includes(q) || String(o.comment || '').toLowerCase().includes(q))) {
				return true;
			}
		}
		return false;
	};
	const profileMatchesSearch = p => profileDirectMatches(p) || catalogHasMatchingObject(p);

	const clearDbDropHighlights = () => {
		qsa('#view-dbconn .drop-target').forEach(el => el.classList.remove('drop-target'));
	};

	const renderProfileNode = (p, depth) => {
		const connected = state.dbconn.connectedProfileIds.has(p.id);
		const objMatched = q ? catalogHasMatchingObject(p) : false;
		const directMatched = profileDirectMatches(p);
		const expanded = connected && (state.dbconn.expandedProfiles.has(p.id) || objMatched);
		const catalog = connected ? state.dbconn.catalogs.get(p.id) : null;
		const envLabel = p.environment === 'production' ? '운영' : (p.environment === 'staging' ? '스테이징' : '개발');
		const iconSrc = dbDialectIconPath(p, connected);
		const row = document.createElement('div');
		row.className = 'tree-row' + (state.dbconn.activeProfileId === p.id && connected ? ' active' : '');
		row.draggable = true;
		row.dataset.dbProfileId = p.id;
		row.style.paddingLeft = `${depth * 14 + 6}px`;
		row.innerHTML = `
			<span class="tree-icon" style="width:12px">${expanded ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span>
			<img class="db-dialect-icon" src="${iconSrc}" alt="${p.dialect}" title="${p.dialect.toUpperCase()} · ${envLabel}${connected ? ' · 연결됨' : ' · 연결 안 됨'}">
			<span class="tree-name"></span>
			${p.useLocalBridge ? '<span class="format-badge" title="내 PC 로컬 브리지(127.0.0.1)에서 직접 연결">로컬</span>' : ''}
			${p.readOnly ? '<span class="format-badge" title="읽기 전용">RO</span>' : ''}
			<button type="button" class="tree-action-btn">${SVG_ICONS.more}</button>`;
		qs('.tree-name', row).textContent = p.name;
		row.addEventListener('dragstart', e => {
			state.dbconn.draggingTreeItem = { type: 'profile', id: p.id };
			row.classList.add('dragging');
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', `db-profile:${p.id}`);
		});
		row.addEventListener('dragend', () => {
			state.dbconn.draggingTreeItem = null;
			row.classList.remove('dragging');
			clearDbDropHighlights();
		});
		row.addEventListener('click', () => {
			state.dbconn.selectedFolder = '';
			void toggleDbProfileExpand(p);
		});
		const openProfileMenu = (x, y) => {
			const menuItems = connected
				? [
					{ label: '스키마 새로고침', onClick: () => void connectDbProfile(p, { expand: true, forceReload: true }) },
					{ label: '연결 해제', onClick: () => disconnectDbProfile(p) }
				]
				: [
					{ label: '연결', onClick: () => void connectDbProfile(p, { expand: true, forceReload: false }) }
				];
			menuItems.push(
				{ label: '연결 테스트', onClick: () => void testDbProfile(p.id) },
				{ label: '새 SQL 편집기', onClick: () => addSqlTab('', p.id) },
				{ label: '연결 URL 복사', onClick: () => copyDbConnectionUrl(p) },
				'divider',
				{ label: '편집', onClick: () => openDbProfileModal(p) },
				{ label: '이름 변경', shortcut: 'F2', onClick: () => void renameDbProfile(p) },
				{ label: '복사', onClick: () => { state.dbconn.clipboardProfile = p; toast('연결을 복사했습니다.'); } },
				'divider',
				{ label: '삭제', danger: true, onClick: () => void deleteDbProfile(p) }
			);
			showContextMenu(x, y, menuItems);
		};
		qs('.tree-action-btn', row).addEventListener('click', e => {
			e.stopPropagation();
			const r = e.currentTarget.getBoundingClientRect();
			openProfileMenu(r.left, r.bottom + 4);
		});
		row.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openProfileMenu(e.clientX, e.clientY); });
		host.append(row);

		if (expanded && catalog) {
			const dbObjKey = (profileId, ref) => `${profileId}::${ref.kind}::${ref.schema}.${ref.table ? `${ref.table}.` : ''}${ref.name}`;
			const iconForObjectKind = kind => {
				if (kind === 'table') return SVG_ICONS.table;
				if (kind === 'view' || kind === 'materialized-view') return SVG_ICONS.view;
				if (kind === 'index') return SVG_ICONS.index;
				if (kind === 'sequence') return SVG_ICONS.sequence;
				if (kind === 'function' || kind === 'procedure' || kind === 'package') return SVG_ICONS.routine;
				return SVG_ICONS.object;
			};

			const handleObjectRowClick = (e, objKey, objRef, isRelation) => {
				if (e.shiftKey && state.dbconn.lastSelectedObjectKey) {
					const order = state.dbconn.visibleObjectOrder;
					const fromIdx = order.findIndex(x => x.key === state.dbconn.lastSelectedObjectKey);
					const toIdx = order.findIndex(x => x.key === objKey);
					if (fromIdx !== -1 && toIdx !== -1) {
						const [lo, hi] = fromIdx < toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx];
						if (!(e.ctrlKey || e.metaKey)) state.dbconn.selectedObjects.clear();
						for (let i = lo; i <= hi; i++) {
							if (order[i].ref.profileId === objRef.profileId) {
								state.dbconn.selectedObjects.set(order[i].key, order[i].ref);
							}
						}
						renderDbProfiles();
						return;
					}
				}
				if (e.ctrlKey || e.metaKey) {
					// Keep multi-select within same DB connection
					for (const [k, v] of state.dbconn.selectedObjects.entries()) {
						if (v.profileId !== objRef.profileId) state.dbconn.selectedObjects.delete(k);
					}
					if (state.dbconn.selectedObjects.has(objKey)) state.dbconn.selectedObjects.delete(objKey);
					else state.dbconn.selectedObjects.set(objKey, objRef);
					state.dbconn.lastSelectedObjectKey = objKey;
					renderDbProfiles();
					return;
				}
				state.dbconn.selectedObjects = new Map([[objKey, objRef]]);
				state.dbconn.lastSelectedObjectKey = objKey;
				if (isRelation) {
					void toggleDbTableColumns(p, objRef.schema, objRef.name);
				} else {
					renderDbProfiles();
				}
			};

			const openObjectContextMenu = (e, objKey, objRef, isRelation) => {
				e.preventDefault();
				e.stopPropagation();
				if (!state.dbconn.selectedObjects.has(objKey)) {
					state.dbconn.selectedObjects = new Map([[objKey, objRef]]);
					state.dbconn.lastSelectedObjectKey = objKey;
					renderDbProfiles();
				}
				const selected = [...state.dbconn.selectedObjects.values()].filter(o => o.profileId === p.id);
				const multi = selected.length > 1;
				if (multi) {
					showContextMenu(e.clientX, e.clientY, [
						{ label: `선택한 ${selected.length}개 DDL 추출 (새 탭)`, onClick: () => void extractAndOpenDdl(p, selected, 'tab') },
						{ label: `선택한 ${selected.length}개 DDL 복사`, onClick: () => void extractAndOpenDdl(p, selected, 'copy') },
						{ label: `선택한 ${selected.length}개 이름 복사`, onClick: () => { void copyTextToClipboard(selected.map(o => `${o.schema}.${o.name}`).join('\n')); toast(`${selected.length}개 이름을 복사했습니다.`); } },
						'divider',
						{ label: `선택한 ${selected.length}개 삭제 (DROP)`, danger: true, onClick: () => void dropDbObjectsWithConfirm(p, selected) }
					]);
					return;
				}
				const items = [];
				if (isRelation) {
					items.push(
						{ label: '상위 200건 조회', onClick: () => void selectTop200(p, objRef.schema, objRef.name) },
						{ label: '상세 보기', onClick: () => void openDbObjectDetailModal(p, objRef) },
						{ label: '컬럼 보기', onClick: () => void toggleDbTableColumns(p, objRef.schema, objRef.name, true) },
						'divider',
						{ label: 'SELECT 쿼리 생성', onClick: () => void generateTableDmlQuery(p, objRef, 'select') },
						{ label: 'INSERT 템플릿 생성', onClick: () => void generateTableDmlQuery(p, objRef, 'insert') }
					);
				} else {
					items.push(
						{ label: '상세 보기', onClick: () => void openDbObjectDetailModal(p, objRef) }
					);
				}
				items.push(
					'divider',
					{ label: 'DDL 쿼리 추출 (새 탭)', onClick: () => void extractAndOpenDdl(p, [objRef], 'tab') },
					{ label: 'DDL 클립보드 복사', onClick: () => void extractAndOpenDdl(p, [objRef], 'copy') },
					{ label: '이름 복사', onClick: () => { void copyTextToClipboard(`${objRef.schema}.${objRef.name}`); toast('이름을 복사했습니다.'); } },
					'divider',
					{ label: '삭제 (DROP)', danger: true, onClick: () => void dropDbObjectsWithConfirm(p, [objRef]) }
				);
				showContextMenu(e.clientX, e.clientY, items);
			};

			for (const schema of catalog.schemas || []) {
				const schemaKey = `${p.id}::${schema.name}`;
				const schemaNameMatches = !q || directMatched || String(schema.name || '').toLowerCase().includes(q);
				const filterObjList = list => (!q || schemaNameMatches)
					? (list || [])
					: (list || []).filter(o => String(o.name || '').toLowerCase().includes(q) || String(o.comment || '').toLowerCase().includes(q));
				const tablesList = filterObjList(schema.tables);
				const viewsList = filterObjList(schema.views);
				const indexesList = filterObjList(schema.indexes);
				const sequencesList = filterObjList(schema.sequences);
				const routinesList = filterObjList(schema.routines);
				const othersList = filterObjList(schema.others);
				const totalCount = tablesList.length + viewsList.length + indexesList.length + sequencesList.length + routinesList.length + othersList.length;
				if (q && !schemaNameMatches && totalCount === 0) continue;
				const schemaOpen = state.dbconn.expandedSchemas.has(schemaKey) || (Boolean(q) && !directMatched && totalCount > 0);

				const sRow = document.createElement('div');
				sRow.className = 'tree-row';
				sRow.style.paddingLeft = `${(depth + 1) * 14 + 6}px`;
				sRow.innerHTML = `<span class="tree-icon" style="width:12px">${schemaOpen ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${totalCount}</span>`;
				qs('.tree-name', sRow).textContent = schema.name;
				sRow.addEventListener('click', () => {
					if (schemaOpen) state.dbconn.expandedSchemas.delete(schemaKey);
					else {
						state.dbconn.expandedSchemas.add(schemaKey);
						state.dbconn.expandedCategories.add(`${schemaKey}::tables`);
					}
					renderDbProfiles();
				});
				host.append(sRow);

				if (schemaOpen) {
					const categories = [
						{ id: 'tables', label: '테이블', items: tablesList, relation: true },
						{ id: 'views', label: '뷰', items: viewsList, relation: true },
						{ id: 'indexes', label: '인덱스', items: indexesList, relation: false },
						{ id: 'sequences', label: '시퀀스', items: sequencesList, relation: false },
						{ id: 'routines', label: '함수 · 프로시저', items: routinesList, relation: false }
					];
					if (othersList.length) {
						categories.push({ id: 'others', label: '기타 객체', items: othersList, relation: false });
					}

					for (const cat of categories) {
						if (q && !directMatched && !cat.items.length) continue;
						const catKey = `${schemaKey}::${cat.id}`;
						const catOpen = state.dbconn.expandedCategories.has(catKey) || (Boolean(q) && !directMatched && cat.items.length > 0);
						const catRow = document.createElement('div');
						catRow.className = 'tree-row';
						catRow.style.paddingLeft = `${(depth + 2) * 14 + 6}px`;
						catRow.innerHTML = `<span class="tree-icon" style="width:12px">${catOpen ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${cat.items.length}</span>`;
						qs('.tree-name', catRow).textContent = cat.label;
						catRow.addEventListener('click', () => {
							if (catOpen) state.dbconn.expandedCategories.delete(catKey);
							else state.dbconn.expandedCategories.add(catKey);
							renderDbProfiles();
						});
						host.append(catRow);

						if (catOpen) {
							if (!cat.items.length) {
								const emptyRow = document.createElement('div');
								emptyRow.className = 'tree-row muted';
								emptyRow.style.paddingLeft = `${(depth + 3) * 14 + 18}px`;
								emptyRow.textContent = '항목 없음';
								host.append(emptyRow);
								continue;
							}
							for (const obj of cat.items) {
								const objRef = {
									profileId: p.id,
									schema: obj.schema || schema.name,
									name: obj.name,
									kind: obj.kind || (cat.id === 'views' ? 'view' : 'table'),
									table: obj.table,
									dropArguments: obj.dropArguments
								};
								const objKey = dbObjKey(p.id, objRef);
								state.dbconn.visibleObjectOrder.push({ key: objKey, ref: objRef });
								const isSelected = state.dbconn.selectedObjects.has(objKey);

								if (cat.relation) {
									const tblKey = `${p.id}::${schema.name}.${obj.name}`;
									const tblOpen = state.dbconn.expandedTables.has(tblKey);
									const tRow = document.createElement('div');
									tRow.className = 'tree-row' + (isSelected ? ' selected' : '');
									tRow.style.paddingLeft = `${(depth + 3) * 14 + 6}px`;
									const subText = obj.estimatedRows !== undefined ? `~${obj.estimatedRows.toLocaleString()}행` : (obj.kind === 'materialized-view' ? 'MVIEW' : '');
									tRow.innerHTML = `<span class="tree-icon" style="width:12px">${tblOpen ? SVG_ICONS.chevronOpen : SVG_ICONS.chevronClosed}</span><span class="tree-icon">${iconForObjectKind(objRef.kind)}</span><span class="tree-name"></span>${subText ? `<span class="tree-sub">${subText}</span>` : ''}`;
									qs('.tree-name', tRow).textContent = obj.name;
									tRow.title = obj.comment ? `${obj.name} — ${obj.comment}` : `${schema.name}.${obj.name}`;
									tRow.addEventListener('click', e => handleObjectRowClick(e, objKey, objRef, true));
									tRow.addEventListener('dblclick', () => void selectTop200(p, schema.name, obj.name));
									tRow.addEventListener('contextmenu', e => openObjectContextMenu(e, objKey, objRef, true));
									host.append(tRow);

									if (tblOpen) {
										const cols = state.dbconn.columnsCache.get(tblKey) || [];
										for (const c of cols) {
											const cRow = document.createElement('div');
											cRow.className = 'tree-row';
											cRow.style.paddingLeft = `${(depth + 4) * 14 + 6}px`;
											cRow.innerHTML = `<span class="tree-icon">${c.isPrimaryKey ? SVG_ICONS.key : SVG_ICONS.column}</span><span class="tree-name"></span><span class="tree-sub"></span>`;
											qs('.tree-name', cRow).textContent = c.name;
											qs('.tree-sub', cRow).textContent = `${c.typeName}${c.nullable === false ? ' NN' : ''}`;
											cRow.title = c.comment ? `${c.name} (${c.typeName}) — ${c.comment}` : `${c.name} (${c.typeName})`;
											cRow.addEventListener('dblclick', () => void openDbObjectDetailModal(p, objRef));
											cRow.addEventListener('contextmenu', e => {
												e.preventDefault();
												e.stopPropagation();
												showContextMenu(e.clientX, e.clientY, [
													{ label: '컬럼 이름 복사', onClick: () => { void copyTextToClipboard(c.name); toast('컬럼 이름을 복사했습니다.'); } },
													{ label: '테이블 상세 보기', onClick: () => void openDbObjectDetailModal(p, objRef) }
												]);
											});
											host.append(cRow);
										}
									}
								} else {
									const oRow = document.createElement('div');
									oRow.className = 'tree-row' + (isSelected ? ' selected' : '');
									oRow.style.paddingLeft = `${(depth + 3) * 14 + 18}px`;
									oRow.innerHTML = `<span class="tree-icon">${iconForObjectKind(objRef.kind)}</span><span class="tree-name"></span>${obj.detail ? '<span class="tree-sub"></span>' : ''}`;
									qs('.tree-name', oRow).textContent = obj.name;
									if (obj.detail) qs('.tree-sub', oRow).textContent = obj.detail;
									oRow.title = obj.comment ? `${obj.name} — ${obj.comment}` : `${obj.name}${obj.detail ? ` (${obj.detail})` : ''}`;
									oRow.addEventListener('click', e => handleObjectRowClick(e, objKey, objRef, false));
									oRow.addEventListener('dblclick', () => void openDbObjectDetailModal(p, objRef));
									oRow.addEventListener('contextmenu', e => openObjectContextMenu(e, objKey, objRef, false));
									host.append(oRow);
								}
							}
						}
					}
				}
			}
		}
	};

	// Group by folder
	const grouped = new Map();
	for (const f of state.dbconn.folders) grouped.set(f, []);
	const rootProfiles = [];
	for (const p of state.dbconn.profiles) {
		if (!profileMatchesSearch(p)) continue;
		if (p.folder) {
			if (!grouped.has(p.folder)) grouped.set(p.folder, []);
			grouped.get(p.folder).push(p);
		} else {
			rootProfiles.push(p);
		}
	}

	let renderedCount = 0;
	for (const [folder, list] of grouped.entries()) {
		const folderNameMatch = q && folder.toLowerCase().includes(q);
		if (q && !folderNameMatch && !list.length) continue;
		renderedCount += 1;
		const collapsed = !q && state.dbconn.collapsedFolders.has(folder);
		const fRow = document.createElement('div');
		fRow.className = 'tree-row' + (state.dbconn.selectedFolder === folder ? ' active' : '');
		fRow.draggable = true;
		fRow.dataset.dbFolder = folder;
		fRow.style.paddingLeft = '6px';
		fRow.innerHTML = `<span class="tree-icon" style="width:12px">${collapsed ? SVG_ICONS.chevronClosed : SVG_ICONS.chevronOpen}</span><span class="tree-icon">${SVG_ICONS.folder}</span><span class="tree-name"></span><span class="tree-sub">${list.length || ''}</span>`;
		qs('.tree-name', fRow).textContent = folder;
		fRow.addEventListener('click', () => {
			state.dbconn.selectedFolder = folder;
			if (state.dbconn.collapsedFolders.has(folder)) state.dbconn.collapsedFolders.delete(folder);
			else state.dbconn.collapsedFolders.add(folder);
			localStorage.setItem('htools.db.collapsedFolders', JSON.stringify([...state.dbconn.collapsedFolders]));
			renderDbProfiles();
		});
		fRow.addEventListener('dragstart', e => {
			state.dbconn.draggingTreeItem = { type: 'folder', folder };
			fRow.classList.add('dragging');
			e.dataTransfer.effectAllowed = 'move';
			e.dataTransfer.setData('text/plain', `db-folder:${folder}`);
		});
		fRow.addEventListener('dragend', () => {
			state.dbconn.draggingTreeItem = null;
			fRow.classList.remove('dragging');
			clearDbDropHighlights();
		});
		fRow.addEventListener('dragover', e => {
			const dragging = state.dbconn.draggingTreeItem;
			if (!dragging) return;
			if (dragging.type === 'folder' && (dragging.folder === folder || folder.startsWith(`${dragging.folder}/`))) return;
			e.preventDefault();
			e.stopPropagation();
			e.dataTransfer.dropEffect = 'move';
			clearDbDropHighlights();
			fRow.classList.add('drop-target');
		});
		fRow.addEventListener('dragleave', () => fRow.classList.remove('drop-target'));
		fRow.addEventListener('drop', e => {
			const dragging = state.dbconn.draggingTreeItem;
			if (!dragging) return;
			e.preventDefault();
			e.stopPropagation();
			state.dbconn.draggingTreeItem = null;
			clearDbDropHighlights();
			void moveDbTreeItem(dragging, folder);
		});
		fRow.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: '커넥션 추가', onClick: () => openDbProfileModal(null, folder) },
				{ label: '폴더 삭제', danger: true, onClick: async () => {
					const ok = await openConfirmModal({ title: '폴더 삭제', message: `“${folder}” 폴더를 삭제할까요? (안의 연결은 최상위로 이동됩니다)`, confirmLabel: '삭제', danger: true });
					if (!ok) return;
					await api(`/api/dbconn/folders?folder=${encodeURIComponent(folder)}`, { method: 'DELETE' });
					await loadDbProfiles();
				}}
			]);
		});
		host.append(fRow);
		if (!collapsed) {
			for (const p of list) renderProfileNode(p, 1);
		}
	}
	for (const p of rootProfiles) {
		renderedCount += 1;
		renderProfileNode(p, 0);
	}
	if (q && renderedCount === 0) {
		const p = document.createElement('p');
		p.className = 'muted pad-sm';
		p.textContent = '일치하는 연결 또는 객체가 없습니다.';
		host.append(p);
	}
}

async function connectDbProfile(profile, { expand = true, forceReload = false, silent = false, selectActive = true } = {}) {
	if (!profile) return false;
	if (forceReload || !state.dbconn.catalogs.has(profile.id) || !state.dbconn.connectedProfileIds.has(profile.id)) {
		try {
			let catalog;
			if (profile.useLocalBridge) {
				const decrypted = await resolveDbProfileForLocalBridge(profile.id);
				catalog = await bridgeApi('/api/db/catalog', { method: 'POST', body: { profile: decrypted } });
			} else {
				catalog = await api(`/api/dbconn/catalog?profileId=${encodeURIComponent(profile.id)}`);
			}
			state.dbconn.catalogs.set(profile.id, catalog);
			state.dbconn.connectedProfileIds.add(profile.id);
			if (expand) {
				state.dbconn.expandedProfiles.add(profile.id);
				if (catalog.schemas?.[0]) {
					const firstSchemaKey = `${profile.id}::${catalog.schemas[0].name}`;
					state.dbconn.expandedSchemas.add(firstSchemaKey);
					state.dbconn.expandedCategories.add(`${firstSchemaKey}::tables`);
				}
			}
			if (selectActive || !state.dbconn.activeProfileId) {
				syncDbConnectionSelector(profile.id);
			} else {
				syncDbConnectionSelector(state.dbconn.activeProfileId);
			}
			persistDbConnectionState();
			renderDbProfiles();
			return true;
		} catch (err) {
			if (!state.dbconn.connectedProfileIds.has(profile.id)) {
				state.dbconn.expandedProfiles.delete(profile.id);
			}
			syncDbConnectionSelector(state.dbconn.activeProfileId);
			renderDbProfiles();
			if (!silent) toast(`연결 실패: ${err.message}`);
			return false;
		}
	}
	if (expand) state.dbconn.expandedProfiles.add(profile.id);
	if (selectActive) syncDbConnectionSelector(profile.id);
	persistDbConnectionState();
	renderDbProfiles();
	return true;
}

function disconnectDbProfile(profile) {
	if (!profile) return;
	state.dbconn.connectedProfileIds.delete(profile.id);
	state.dbconn.catalogs.delete(profile.id);
	state.dbconn.expandedProfiles.delete(profile.id);
	for (const k of [...state.dbconn.expandedSchemas]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.expandedSchemas.delete(k);
	}
	for (const k of [...state.dbconn.expandedCategories]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.expandedCategories.delete(k);
	}
	for (const [k, v] of [...state.dbconn.selectedObjects.entries()]) {
		if (v.profileId === profile.id) state.dbconn.selectedObjects.delete(k);
	}
	for (const k of [...state.dbconn.expandedTables]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.expandedTables.delete(k);
	}
	for (const k of [...state.dbconn.columnsCache.keys()]) {
		if (k.startsWith(`${profile.id}::`)) state.dbconn.columnsCache.delete(k);
	}
	const nextActive = state.dbconn.activeProfileId === profile.id ? null : state.dbconn.activeProfileId;
	syncDbConnectionSelector(nextActive);
	persistDbConnectionState();
	renderDbProfiles();
	toast(`“${profile.name}” 연결을 해제했습니다.`);
}

async function toggleDbProfileExpand(profile) {
	if (state.dbconn.connectedProfileIds.has(profile.id)) {
		syncDbConnectionSelector(profile.id);
		if (state.dbconn.expandedProfiles.has(profile.id)) {
			state.dbconn.expandedProfiles.delete(profile.id);
		} else {
			state.dbconn.expandedProfiles.add(profile.id);
		}
		persistDbConnectionState();
		renderDbProfiles();
		return;
	}
	await connectDbProfile(profile, { expand: true, forceReload: false });
}

async function expandDbProfile(profile, forceReload) {
	return connectDbProfile(profile, { expand: true, forceReload });
}

async function toggleDbTableColumns(profile, schema, table, forceOpen = false) {
	const key = `${profile.id}::${schema}.${table}`;
	if (!forceOpen && state.dbconn.expandedTables.has(key)) {
		state.dbconn.expandedTables.delete(key);
		renderDbProfiles();
		return;
	}
	state.dbconn.expandedTables.add(key);
	if (!state.dbconn.columnsCache.has(key)) {
		try {
			let columns;
			if (profile.useLocalBridge) {
				const decrypted = await resolveDbProfileForLocalBridge(profile.id);
				({ columns } = await bridgeApi('/api/db/columns', { method: 'POST', body: { profile: decrypted, schema, table } }));
			} else {
				({ columns } = await api(`/api/dbconn/columns?profileId=${encodeURIComponent(profile.id)}&schema=${encodeURIComponent(schema)}&table=${encodeURIComponent(table)}`));
			}
			state.dbconn.columnsCache.set(key, columns || []);
		} catch (err) {
			toast(`컬럼 조회 실패: ${err.message}`);
		}
	}
	renderDbProfiles();
}

async function dbRpc(profile, serverPath, bridgePath, body = {}) {
	if (profile.useLocalBridge) {
		const decrypted = await resolveDbProfileForLocalBridge(profile.id);
		try {
			return await bridgeApi(bridgePath, { method: 'POST', body: { profile: decrypted, ...body } });
		} catch (err) {
			if (err?.status === 404) {
				throw new Error('로컬 브리지 에이전트(htools-agent.cjs)가 구버전입니다. 설정에서 새 에이전트를 내려받아 node htools-agent.cjs --install을 실행하세요.');
			}
			throw err;
		}
	}
	return api(serverPath, { method: 'POST', body: { profileId: profile.id, ...body } });
}

function buildClientDropPreviewSql(obj, dialect) {
	const q = name => (dialect === 'mysql' || dialect === 'mariadb')
		? `\`${String(name).replace(/`/g, '``')}\``
		: `"${String(name).replace(/"/g, '""')}"`;
	const qual = (s, n) => (s ? `${q(s)}.${q(n)}` : q(n));
	if (obj.kind === 'index') {
		return (dialect === 'mysql' || dialect === 'mariadb')
			? `DROP INDEX ${q(obj.name)} ON ${qual(obj.schema, obj.table)};`
			: `DROP INDEX ${qual(obj.schema, obj.name)};`;
	}
	const kw = obj.kind === 'materialized-view' ? 'MATERIALIZED VIEW' : String(obj.kind || 'TABLE').toUpperCase();
	const args = (dialect === 'postgres' && (obj.kind === 'function' || obj.kind === 'procedure') && typeof obj.dropArguments === 'string')
		? `(${obj.dropArguments})`
		: '';
	return `DROP ${kw} ${qual(obj.schema, obj.name)}${args};`;
}

async function extractAndOpenDdl(profile, objects, mode = 'tab') {
	if (!profile || !objects?.length) return;
	try {
		toast(`DDL 추출 중 (${objects.length}개)...`);
		const res = await dbRpc(profile, '/api/dbconn/objects/ddl', '/api/db/objects/ddl', { objects });
		const ddl = res.ddl || '';
		if (!ddl.trim()) {
			toast('추출된 DDL이 없습니다.');
			return;
		}
		if (mode === 'copy') {
			await copyTextToClipboard(ddl);
			toast(`${objects.length}개 객체의 DDL을 클립보드에 복사했습니다.`);
		} else {
			const title = objects.length === 1 ? `DDL_${objects[0].name}` : `DDL_${objects.length}개_객체`;
			await addSqlTab(ddl, profile.id, title);
			toast(`${objects.length}개 객체의 DDL을 새 SQL 탭에 열었습니다.`);
		}
	} catch (err) {
		toast(`DDL 추출 실패: ${err.message}`);
	}
}

async function generateTableDmlQuery(profile, objRef, mode = 'select') {
	const key = `${profile.id}::${objRef.schema}.${objRef.name}`;
	let cols = state.dbconn.columnsCache.get(key);
	if (!cols) {
		try {
			if (profile.useLocalBridge) {
				const decrypted = await resolveDbProfileForLocalBridge(profile.id);
				({ columns: cols } = await bridgeApi('/api/db/columns', { method: 'POST', body: { profile: decrypted, schema: objRef.schema, table: objRef.name } }));
			} else {
				({ columns: cols } = await api(`/api/dbconn/columns?profileId=${encodeURIComponent(profile.id)}&schema=${encodeURIComponent(objRef.schema)}&table=${encodeURIComponent(objRef.name)}`));
			}
			state.dbconn.columnsCache.set(key, cols || []);
		} catch {
			cols = [];
		}
	}
	const qualified = objRef.schema ? `${objRef.schema}.${objRef.name}` : objRef.name;
	const colNames = (cols || []).map(c => c.name);
	let sql;
	if (mode === 'insert') {
		const colsPart = colNames.length ? colNames.join(', ') : 'col1, col2';
		const valsPart = colNames.length ? colNames.map(c => `/* ${c} */ ''`).join(', ') : "'', ''";
		sql = `INSERT INTO ${qualified} (${colsPart})\nVALUES (${valsPart});`;
	} else {
		const colsPart = colNames.length ? colNames.join(',\n       ') : '*';
		sql = `SELECT ${colsPart}\n  FROM ${qualified};`;
	}
	await addSqlTab(sql, profile.id, `${mode.toUpperCase()}_${objRef.name}`);
}

async function dropDbObjectsWithConfirm(profile, objects) {
	if (!profile || !objects?.length) return;
	if (profile.readOnly) {
		toast('읽기 전용 연결에서는 객체를 삭제할 수 없습니다.');
		return;
	}
	const previewSql = objects.map(o => buildClientDropPreviewSql(o, profile.dialect)).join('\n');
	const isProd = profile.environment === 'production';

	openModal(`객체 삭제 (${objects.length}개)`, (body, close) => {
		body.innerHTML = `
			<div class="stack-gap">
				<p style="margin:0;line-height:1.5;font-size:12.5px">
					<strong>${profile.name}</strong> 연결에서 다음 <strong>${objects.length}개</strong> 객체를 영구 삭제(DROP)합니다. 이 작업은 되돌릴 수 없습니다.
				</p>
				<pre class="db-drop-preview"></pre>
				${isProd ? `<label class="field"><span style="color:var(--vscode-errorForeground)">운영 DB 보호: 계속하려면 아래에 <code>DROP</code> 을 입력하세요.</span><input id="db-drop-confirm-input" type="text" placeholder="DROP" autocomplete="off"></label>` : ''}
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="button" class="btn danger" id="m-drop" ${isProd ? 'disabled' : ''}>영구 삭제 실행</button>
				</div>
			</div>`;
		qs('.db-drop-preview', body).textContent = previewSql;
		qs('#m-cancel', body).addEventListener('click', close);
		const dropBtn = qs('#m-drop', body);
		if (isProd) {
			const input = qs('#db-drop-confirm-input', body);
			input.addEventListener('input', () => { dropBtn.disabled = input.value.trim().toUpperCase() !== 'DROP'; });
			setTimeout(() => input.focus(), 20);
		}
		dropBtn.addEventListener('click', async () => {
			dropBtn.disabled = true;
			dropBtn.textContent = '삭제 중...';
			try {
				const res = await dbRpc(profile, '/api/dbconn/objects/drop', '/api/db/objects/drop', { objects });
				close();
				state.dbconn.selectedObjects.clear();
				state.dbconn.lastSelectedObjectKey = null;
				toast(`${res.dropped}개 객체를 삭제했습니다.`);
				await connectDbProfile(profile, { expand: true, forceReload: true, selectActive: profile.id === state.dbconn.activeProfileId });
			} catch (err) {
				dropBtn.disabled = false;
				dropBtn.textContent = '영구 삭제 실행';
				toast(`삭제 실패: ${err.message}`);
			}
		});
	});
}

async function openDbObjectDetailModal(profile, ref) {
	if (!profile || !ref) return;
	openModal(`객체 상세 — ${ref.schema ? `${ref.schema}.` : ''}${ref.name}`, (body, close) => {
		body.innerHTML = '<p class="muted pad-sm">객체 정보를 불러오는 중...</p>';
		void (async () => {
			try {
				const detail = await dbRpc(profile, '/api/dbconn/objects/detail', '/api/db/objects/detail', { ref });
				const tabs = [];
				if (detail.columns?.length) tabs.push({ id: 'columns', label: `컬럼 (${detail.columns.length})` });
				if (detail.indexes?.length) tabs.push({ id: 'indexes', label: `인덱스 (${detail.indexes.length})` });
				if (detail.foreignKeys?.length || detail.referencedBy?.length) {
					tabs.push({ id: 'fks', label: `외래 키 (${(detail.foreignKeys?.length || 0) + (detail.referencedBy?.length || 0)})` });
				}
				if (detail.attributes?.length) tabs.push({ id: 'attrs', label: `속성 (${detail.attributes.length})` });
				tabs.push({ id: 'ddl', label: detail.definitionIsApproximate ? 'DDL (근사)' : 'DDL' });

				let activeDetailTab = tabs[0].id;
				const renderDetail = () => {
					body.replaceChildren();
					const tabBar = document.createElement('div');
					tabBar.className = 'db-detail-tabs';
					for (const t of tabs) {
						const btn = document.createElement('button');
						btn.type = 'button';
						btn.className = 'db-detail-tab' + (t.id === activeDetailTab ? ' active' : '');
						btn.textContent = t.label;
						btn.addEventListener('click', () => { activeDetailTab = t.id; renderDetail(); });
						tabBar.append(btn);
					}
					body.append(tabBar);

					const pane = document.createElement('div');
					pane.className = 'db-detail-pane';

					if (activeDetailTab === 'columns') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>이름</th><th>타입</th><th>NULL</th><th>PK</th><th>기본값</th><th>코멘트</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						for (const c of detail.columns || []) {
							const tr = document.createElement('tr');
							[c.name, c.typeName, c.nullable ? 'YES' : 'NO', c.isPrimaryKey ? 'PK' : '', c.defaultValue ?? '', c.comment ?? ''].forEach(v => {
								const td = document.createElement('td');
								td.textContent = String(v);
								tr.append(td);
							});
							tb.append(tr);
						}
						pane.append(tbl);
					} else if (activeDetailTab === 'indexes') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>인덱스명</th><th>UNIQUE</th><th>컬럼</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						for (const idx of detail.indexes || []) {
							const tr = document.createElement('tr');
							[idx.name, idx.unique ? 'UNIQUE' : '', (idx.columns || []).join(', ')].forEach(v => {
								const td = document.createElement('td');
								td.textContent = String(v);
								tr.append(td);
							});
							tb.append(tr);
						}
						pane.append(tbl);
					} else if (activeDetailTab === 'fks') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>방향</th><th>제약명</th><th>컬럼</th><th>참조 대상</th><th>ON DELETE</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						const pushFks = (dirLabel, list) => {
							for (const fk of list || []) {
								const tr = document.createElement('tr');
								[dirLabel, fk.name, `${fk.table}(${(fk.columns || []).join(', ')})`, `${fk.referencedSchema}.${fk.referencedTable}(${(fk.referencedColumns || []).join(', ')})`, fk.onDelete || ''].forEach(v => {
									const td = document.createElement('td');
									td.textContent = String(v);
									tr.append(td);
								});
								tb.append(tr);
							}
						};
						pushFks('참조 →', detail.foreignKeys);
						pushFks('← 피참조', detail.referencedBy);
						pane.append(tbl);
					} else if (activeDetailTab === 'attrs') {
						const tbl = document.createElement('table');
						tbl.className = 'db-detail-table';
						tbl.innerHTML = '<thead><tr><th>항목</th><th>값</th></tr></thead><tbody></tbody>';
						const tb = qs('tbody', tbl);
						for (const a of detail.attributes || []) {
							const tr = document.createElement('tr');
							const td1 = document.createElement('td'); td1.textContent = a.label;
							const td2 = document.createElement('td'); td2.textContent = a.value;
							tr.append(td1, td2);
							tb.append(tr);
						}
						pane.append(tbl);
					} else {
						const pre = document.createElement('pre');
						pre.className = 'db-detail-ddl';
						pre.textContent = detail.definition || '-- DDL 정보를 가져올 수 없습니다.';
						pane.append(pre);
					}
					body.append(pane);

					if (detail.notes?.length) {
						const note = document.createElement('p');
						note.className = 'muted';
						note.style.cssText = 'margin:8px 0 0;font-size:11.5px';
						note.textContent = detail.notes.join(' · ');
						body.append(note);
					}

					const footer = document.createElement('div');
					footer.className = 'btn-row';
					footer.style.cssText = 'justify-content:flex-end;margin-top:10px';
					if (detail.definition) {
						const copyBtn = document.createElement('button');
						copyBtn.type = 'button';
						copyBtn.className = 'btn small';
						copyBtn.textContent = 'DDL 복사';
						copyBtn.addEventListener('click', () => { void copyTextToClipboard(detail.definition); toast('DDL을 클립보드에 복사했습니다.'); });
						const openBtn = document.createElement('button');
						openBtn.type = 'button';
						openBtn.className = 'btn small primary';
						openBtn.textContent = '새 SQL 탭으로 열기';
						openBtn.addEventListener('click', () => { close(); void addSqlTab(detail.definition, profile.id, `DDL_${ref.name}`); });
						footer.append(copyBtn, openBtn);
					}
					const closeBtn = document.createElement('button');
					closeBtn.type = 'button';
					closeBtn.className = 'btn small';
					closeBtn.textContent = '닫기';
					closeBtn.addEventListener('click', close);
					footer.append(closeBtn);
					body.append(footer);
				};
				renderDetail();
			} catch (err) {
				body.innerHTML = `<p class="form-error pad-sm">${err.message}</p>`;
			}
		})();
	});
}

async function runExplainSql(analyze = false) {
	const profileId = getActiveDbProfileId();
	if (!profileId || !state.dbconn.connectedProfileIds.has(profileId)) {
		toast('먼저 데이터베이스에 연결하세요.');
		return;
	}
	const sql = extractStatementAtCursor(qs('#db-sql')).trim();
	if (!sql) {
		toast('실행 계획을 볼 SQL을 입력하세요.');
		return;
	}
	const profile = state.dbconn.profiles.find(p => p.id === profileId);
	if (!profile) return;

	if (analyze) {
		const ok = await openConfirmModal({
			title: '실행 계획 측정 (EXPLAIN ANALYZE)',
			message: 'EXPLAIN ANALYZE는 구문을 실제로 실행해 실행 통계를 측정합니다. 계속할까요?',
			confirmLabel: '실행'
		});
		if (!ok) return;
	}

	setDbResultsVisible(true);
	const rTab = {
		id: `explain-${Date.now()}`,
		title: `${analyze ? 'ANALYZE' : 'EXPLAIN'}: ${makeSqlTitle(sql)}`,
		pinned: false,
		result: null,
		error: null,
		sortCol: -1,
		sortDir: 'asc',
		selectedRows: new Set()
	};
	state.dbconn.resultTabs = [...state.dbconn.resultTabs.filter(t => t.pinned), rTab];
	state.dbconn.activeResultTabId = rTab.id;
	qs('#db-result-meta').textContent = '실행 계획 조회 중...';
	qs('#db-result-wrap').replaceChildren();
	renderDbResultTabs();

	try {
		const res = await dbRpc(profile, '/api/dbconn/explain', '/api/db/explain', { sql, analyze });
		if (res.result) {
			rTab.result = res.result;
		} else {
			rTab.result = { kind: 'explain', text: res.text || '', note: res.note || '', sql };
		}
		renderActiveResultTab();
	} catch (err) {
		rTab.error = err.message;
		renderActiveResultTab();
	}
}

function copyDbConnectionUrl(profile) {
	const scheme = profile.dialect === 'postgres' ? 'postgresql' : profile.dialect;
	const userPart = profile.user ? `${encodeURIComponent(profile.user)}@` : '';
	const dbPart = profile.database ? `/${encodeURIComponent(profile.database)}` : '';
	const url = `${scheme}://${userPart}${profile.host}:${profile.port}${dbPart}`;
	void copyTextToClipboard(url);
	toast('연결 URL을 복사했습니다 (비밀번호 제외).');
}

function parseDbConnectionUrl(raw) {
	const text = String(raw || '').trim();
	const m = /^(mysql|mariadb|postgres|postgresql|oracle):\/\/(.+)$/i.exec(text);
	if (!m) throw new Error('지원 형식: mysql://, mariadb://, postgres://, oracle://');
	const rawScheme = m[1].toLowerCase();
	const dialect = rawScheme === 'postgresql' ? 'postgres' : rawScheme;
	const defaults = { mysql: 3306, mariadb: 3306, postgres: 5432, oracle: 1521 };
	const parsed = new URL(`http://${m[2]}`);
	return {
		dialect,
		host: parsed.hostname || 'localhost',
		port: Number(parsed.port) || defaults[dialect],
		user: decodeURIComponent(parsed.username || ''),
		password: decodeURIComponent(parsed.password || ''),
		database: decodeURIComponent((parsed.pathname || '').replace(/^\/+/, '')),
		name: `${dialect.toUpperCase()} (${parsed.hostname || 'localhost'})`
	};
}

function openDbUrlModal(defaultFolder = '') {
	openModal('URL로 커넥션 추가', (body, close) => {
		body.innerHTML = `
			<form class="stack-gap">
				<label class="field">
					<span>연결 URL (mysql:// · mariadb:// · postgresql:// · oracle://)</span>
					<input name="url" type="text" required placeholder="postgresql://user:pass@host:5432/dbname" autocomplete="off">
				</label>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">파싱 후 입력창 열기</button>
				</div>
			</form>`;
		qs('#m-cancel', body).addEventListener('click', close);
		qs('input[name="url"]', body).focus();
		qs('form', body).addEventListener('submit', e => {
			e.preventDefault();
			try {
				const draft = parseDbConnectionUrl(qs('input[name="url"]', body).value);
				close();
				openDbProfileModal({ ...draft, _isDraft: true, folder: defaultFolder }, defaultFolder);
			} catch (err) {
				toast(err.message);
			}
		});
	});
}

function exportActiveDbResult(format = 'csv') {
	const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
	if (!tab?.result?.rows?.length) return;
	const cols = tab.result.columns.map(c => c.name);
	const sorted = getSortedRows(tab);
	const rows = tab.selectedRows.size > 0 ? sorted.filter((_, idx) => tab.selectedRows.has(idx)) : sorted;
	let content;
	let mime;
	let ext;
	if (format === 'json') {
		const objects = rows.map(r => {
			const obj = {};
			cols.forEach((c, i) => { obj[c] = r[i]; });
			return obj;
		});
		content = JSON.stringify(objects, null, 2) + '\n';
		mime = 'application/json;charset=utf-8';
		ext = 'json';
	} else {
		const escCsv = v => {
			if (v === null || v === undefined) return '';
			const s = String(v);
			return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
		};
		content = '\ufeff' + [cols.map(escCsv).join(','), ...rows.map(r => r.map(escCsv).join(','))].join('\r\n');
		mime = 'text/csv;charset=utf-8';
		ext = 'csv';
	}
	const blob = new Blob([content], { type: mime });
	const url = URL.createObjectURL(blob);
	const a = document.createElement('a');
	a.href = url;
	a.download = `query-result-${Date.now()}.${ext}`;
	document.body.append(a);
	a.click();
	a.remove();
	setTimeout(() => URL.revokeObjectURL(url), 5000);
	toast(`${rows.length}행을 ${ext.toUpperCase()} 파일로 저장했습니다.`);
}

async function selectTop200(profile, schema, table) {
	syncDbConnectionSelector(profile.id);
	const qualified = schema ? `${schema}.${table}` : table;
	const sql = profile.dialect === 'oracle'
		? `SELECT * FROM ${qualified} WHERE ROWNUM <= 200`
		: `SELECT * FROM ${qualified} LIMIT 200;`;
	qs('#db-sql').value = sql;
	const tab = getActiveSqlTab();
	if (tab) { tab.sql = sql; tab.profileId = profile.id; }
	closeDrawer();
	await executeSql(sql);
}

function extractStatementAtCursor(textarea) {
	const full = textarea.value;
	const sel = full.slice(textarea.selectionStart, textarea.selectionEnd).trim();
	if (sel) return sel;
	const stmt = extractCurrentStatement(full, textarea.selectionStart);
	return stmt.text.trim() || full.trim();
}

// ── SQL Autocomplete (Ctrl+Space) ─────────────────────────────────────────
const sqlSuggest = {
	open: false,
	items: [],
	activeIndex: 0,
	context: null,
	requestSeq: 0
};

function closeSqlAutocomplete() {
	sqlSuggest.open = false;
	sqlSuggest.items = [];
	sqlSuggest.activeIndex = 0;
	sqlSuggest.context = null;
	const popup = qs('#sql-suggest-popup');
	if (popup) {
		popup.hidden = true;
		popup.replaceChildren();
	}
}

function getTextareaCaretCoords(textarea, position) {
	const style = window.getComputedStyle(textarea);
	const mirror = document.createElement('div');
	const props = [
		'boxSizing', 'width', 'height', 'overflowX', 'overflowY',
		'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth',
		'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft',
		'fontStyle', 'fontVariant', 'fontWeight', 'fontStretch', 'fontSize',
		'fontSizeAdjust', 'lineHeight', 'fontFamily', 'textAlign', 'textTransform',
		'textIndent', 'textDecoration', 'letterSpacing', 'wordSpacing', 'tabSize'
	];
	mirror.style.position = 'fixed';
	mirror.style.visibility = 'hidden';
	mirror.style.pointerEvents = 'none';
	mirror.style.whiteSpace = 'pre-wrap';
	mirror.style.wordWrap = 'break-word';
	mirror.style.top = '0';
	mirror.style.left = '-9999px';
	for (const prop of props) mirror.style[prop] = style[prop];
	mirror.textContent = textarea.value.slice(0, position);
	const marker = document.createElement('span');
	marker.textContent = textarea.value.slice(position, position + 1) || '\u200b';
	mirror.append(marker);
	document.body.append(mirror);

	const rect = textarea.getBoundingClientRect();
	const lineHeight = Number.parseFloat(style.lineHeight) || (Number.parseFloat(style.fontSize) * 1.45) || 19;
	const left = rect.left + marker.offsetLeft - textarea.scrollLeft;
	const top = rect.top + marker.offsetTop - textarea.scrollTop;
	mirror.remove();
	return { left, top, lineHeight };
}

async function ensureSqlAutocompleteCatalog(profile, context) {
	if (!profile) return;
	if (!state.dbconn.catalogs.has(profile.id)) {
		try {
			const catalog = profile.useLocalBridge
				? await bridgeApi('/api/db/catalog', { method: 'POST', body: { profile: await resolveDbProfileForLocalBridge(profile.id) } })
				: await api(`/api/dbconn/catalog?profileId=${encodeURIComponent(profile.id)}`);
			state.dbconn.catalogs.set(profile.id, catalog);
			updateDbStatusbarIndicator(state.dbconn.profiles.find(x => x.id === getActiveDbProfileId()) || null);
			renderDbProfiles();
		} catch {
			return;
		}
	}
	const catalog = state.dbconn.catalogs.get(profile.id);
	const missingTables = findTablesNeedingColumns(context, catalog, state.dbconn.columnsCache, profile.id);
	if (!missingTables.length) return;
	let decrypted = null;
	if (profile.useLocalBridge) {
		try { decrypted = await resolveDbProfileForLocalBridge(profile.id); } catch { return; }
	}
	await Promise.all(missingTables.map(async m => {
		try {
			const { columns } = profile.useLocalBridge
				? await bridgeApi('/api/db/columns', { method: 'POST', body: { profile: decrypted, schema: m.schema, table: m.table } })
				: await api(`/api/dbconn/columns?profileId=${encodeURIComponent(profile.id)}&schema=${encodeURIComponent(m.schema)}&table=${encodeURIComponent(m.table)}`);
			state.dbconn.columnsCache.set(m.key, columns || []);
		} catch { /* ignore individual table column fetch error */ }
	}));
}

function renderSqlSuggestPopup() {
	const popup = qs('#sql-suggest-popup');
	const ta = qs('#db-sql');
	if (!popup || !ta || !sqlSuggest.open || !sqlSuggest.items.length) {
		closeSqlAutocomplete();
		return;
	}
	popup.replaceChildren();
	sqlSuggest.items.forEach((item, idx) => {
		const row = document.createElement('div');
		row.className = 'sql-suggest-item' + (idx === sqlSuggest.activeIndex ? ' active' : '');
		row.setAttribute('role', 'option');
		row.setAttribute('aria-selected', idx === sqlSuggest.activeIndex ? 'true' : 'false');
		const badge = document.createElement('span');
		badge.className = `sql-suggest-badge kind-${item.kind}`;
		badge.textContent = item.kindLabel || item.kind;
		const label = document.createElement('span');
		label.className = 'sql-suggest-label';
		label.textContent = item.label;
		const detail = document.createElement('span');
		detail.className = 'sql-suggest-detail';
		detail.textContent = item.detail || '';
		row.append(badge, label, detail);
		row.addEventListener('mouseenter', () => {
			if (sqlSuggest.activeIndex !== idx) {
				sqlSuggest.activeIndex = idx;
				qsa('.sql-suggest-item', popup).forEach((el, i) => {
					el.classList.toggle('active', i === idx);
					el.setAttribute('aria-selected', i === idx ? 'true' : 'false');
				});
			}
		});
		row.addEventListener('mousedown', e => {
			e.preventDefault();
			acceptSqlSuggestion(idx);
		});
		popup.append(row);
	});

	popup.hidden = false;
	const caret = getTextareaCaretCoords(ta, ta.selectionStart);
	const popupW = Math.min(440, Math.max(240, popup.offsetWidth || 280));
	const popupH = Math.min(240, popup.scrollHeight + 8);
	const left = Math.max(8, Math.min(caret.left, window.innerWidth - popupW - 8));
	const belowTop = caret.top + caret.lineHeight + 3;
	const top = (belowTop + popupH > window.innerHeight - 12 && caret.top - popupH - 4 > 8)
		? (caret.top - popupH - 4)
		: Math.min(belowTop, Math.max(8, window.innerHeight - popupH - 8));
	popup.style.left = `${Math.round(left)}px`;
	popup.style.top = `${Math.round(top)}px`;

	const activeRow = popup.children[sqlSuggest.activeIndex];
	activeRow?.scrollIntoView({ block: 'nearest' });
}

function acceptSqlSuggestion(index = sqlSuggest.activeIndex) {
	const ta = qs('#db-sql');
	const item = sqlSuggest.items[index];
	const ctx = sqlSuggest.context;
	if (!ta || !item || !ctx) {
		closeSqlAutocomplete();
		return;
	}
	const curEnd = ta.selectionStart;
	const start = Math.min(ctx.replaceStart, curEnd);
	const before = ta.value.slice(0, start);
	const after = ta.value.slice(curEnd);
	const insert = item.insertText ?? item.label;
	ta.value = `${before}${insert}${after}`;
	const nextCursor = start + insert.length - (item.cursorOffsetFromEnd || 0);
	ta.setSelectionRange(nextCursor, nextCursor);
	ta.focus();
	closeSqlAutocomplete();

	const tab = getActiveSqlTab();
	if (tab) {
		tab.sql = ta.value;
		scheduleSaveSqlTab(tab);
		renderDbSqlTabs();
	}
}

async function openSqlAutocomplete({ explicit = false } = {}) {
	const ta = qs('#db-sql');
	if (!ta || activeTab !== 'dbconn') return;
	const seq = ++sqlSuggest.requestSeq;
	const profileId = getActiveDbProfileId();
	const profile = state.dbconn.profiles.find(p => p.id === profileId) || null;
	const dialect = profile?.dialect || 'postgres';

	const initialCtx = analyzeSqlContext(ta.value, ta.selectionStart);
	if (initialCtx.suppressed) {
		closeSqlAutocomplete();
		return;
	}
	if (explicit && profile) {
		await ensureSqlAutocompleteCatalog(profile, initialCtx);
		if (seq !== sqlSuggest.requestSeq) return;
	}

	const catalog = profile ? state.dbconn.catalogs.get(profile.id) || null : null;
	const { context, items } = getSqlSuggestions({
		sql: ta.value,
		cursor: ta.selectionStart,
		dialect,
		catalog,
		columnsByKey: state.dbconn.columnsCache,
		profileId: profile?.id || null
	});
	if (!items.length) {
		closeSqlAutocomplete();
		if (explicit) toast('추천할 SQL 자동완성 항목이 없습니다.');
		return;
	}
	sqlSuggest.open = true;
	sqlSuggest.items = items;
	sqlSuggest.activeIndex = 0;
	sqlSuggest.context = context;
	renderSqlSuggestPopup();
}

function setDbResultsVisible(visible) {
	state.dbconn.resultsVisible = visible;
	qs('#db-results-panel').hidden = !visible;
	qs('#db-panel-splitter').hidden = !visible;
	syncLayoutControls();
}

async function executeSql(explicitSql = null) {
	const activeTab = getActiveSqlTab();
	if (activeTab) {
		activeTab.sql = qs('#db-sql').value;
		if (activeTab.dirty) void flushSaveSqlTab(activeTab, false);
	}
	const profileId = getActiveDbProfileId();
	if (!profileId || !state.dbconn.connectedProfileIds.has(profileId)) {
		toast('먼저 데이터베이스에 연결하세요.');
		return;
	}
	const sql = (explicitSql ?? extractStatementAtCursor(qs('#db-sql'))).trim();
	if (!sql) return;

	setDbResultsVisible(true);
	const maxRows = state.dbconn.maxRows || 1000;
	const profile = state.dbconn.profiles.find(p => p.id === profileId);

	// Record history
	state.dbconn.history = [{ sql, profileName: profile?.name || '', at: Date.now() }, ...state.dbconn.history.filter(h => h.sql !== sql)].slice(0, 50);
	localStorage.setItem('htools.db.history', JSON.stringify(state.dbconn.history));
	renderDbHistory();

	// Replace unpinned active tab or create new result tab
	let rTab = state.dbconn.resultTabs.find(t => !t.pinned);
	if (!rTab) {
		rTab = { id: `res-${Date.now()}`, title: makeSqlTitle(sql), pinned: false, result: null, error: null, sortCol: -1, sortDir: 'asc', selectedRows: new Set() };
		state.dbconn.resultTabs.push(rTab);
	} else {
		rTab.title = makeSqlTitle(sql);
		rTab.result = null;
		rTab.error = null;
		rTab.sortCol = -1;
		rTab.selectedRows = new Set();
	}
	state.dbconn.activeResultTabId = rTab.id;
	qs('#db-result-meta').textContent = '쿼리 실행 중...';
	qs('#db-result-wrap').replaceChildren();
	renderDbResultTabs();

	try {
		let res;
		if (profile?.useLocalBridge) {
			const decrypted = await resolveDbProfileForLocalBridge(profileId);
			res = await bridgeApi('/api/db/query', { method: 'POST', body: { profile: decrypted, sql, maxRows } });
		} else {
			res = await api('/api/dbconn/query', { method: 'POST', body: { profileId, sql, maxRows } });
		}
		if (res?.kind === 'multi' && Array.isArray(res.results) && res.results.length > 1) {
			const pinnedTabs = state.dbconn.resultTabs.filter(t => t.pinned);
			const now = Date.now();
			const multiTabs = res.results.map((item, idx) => ({
				id: `res-${now}-${idx}`,
				title: `${idx + 1}. ${makeSqlTitle(item.sql || `쿼리 ${idx + 1}`)}`,
				pinned: false,
				result: item,
				error: null,
				sortCol: -1,
				sortDir: 'asc',
				selectedRows: new Set()
			}));
			state.dbconn.resultTabs = [...pinnedTabs, ...multiTabs];
			const focusTab = [...multiTabs].reverse().find(t => t.result?.kind === 'rows') || multiTabs[multiTabs.length - 1];
			state.dbconn.activeResultTabId = focusTab.id;
			renderDbResultTabs();
			renderActiveResultTab();
			toast(`${res.results.length}개 쿼리를 실행했습니다 (${res.durationMs}ms)`);
		} else {
			rTab.result = res;
			renderActiveResultTab();
		}
	} catch (err) {
		rTab.error = err.message;
		renderActiveResultTab();
	}
}

function makeSqlTitle(sql) {
	const first = sql.replace(/\s+/g, ' ').trim();
	return first.length > 22 ? `${first.slice(0, 22)}…` : first;
}

function renderDbResultTabs() {
	const host = qs('#db-result-tabs');
	host.replaceChildren();
	for (const tab of state.dbconn.resultTabs) {
		const btn = document.createElement('button');
		btn.type = 'button';
		btn.className = 'result-tab-chip' + (tab.id === state.dbconn.activeResultTabId ? ' active' : '');
		btn.textContent = (tab.pinned ? '📌 ' : '') + tab.title;
		btn.addEventListener('click', () => {
			state.dbconn.activeResultTabId = tab.id;
			renderDbResultTabs();
			renderActiveResultTab();
		});
		btn.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: tab.pinned ? '탭 고정 해제' : '탭 고정', onClick: () => { tab.pinned = !tab.pinned; renderDbResultTabs(); } },
				{ label: '탭 닫기', onClick: () => {
					state.dbconn.resultTabs = state.dbconn.resultTabs.filter(t => t.id !== tab.id);
					state.dbconn.activeResultTabId = state.dbconn.resultTabs[0]?.id ?? null;
					renderDbResultTabs();
					renderActiveResultTab();
				}}
			]);
		});
		host.append(btn);
	}
}

function getSortedRows(tab) {
	const rows = tab.result?.rows || [];
	if (tab.sortCol < 0) return rows;
	const col = tab.sortCol;
	const dir = tab.sortDir === 'desc' ? -1 : 1;
	return [...rows].sort((a, b) => {
		const va = a[col];
		const vb = b[col];
		if (va === vb) return 0;
		if (va === null) return 1;
		if (vb === null) return -1;
		if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
		return String(va).localeCompare(String(vb), 'ko', { numeric: true }) * dir;
	});
}

function renderActiveResultTab() {
	const wrap = qs('#db-result-wrap');
	const meta = qs('#db-result-meta');
	const copyBtn = qs('#db-copy-result');
	const exportBtn = qs('#db-export-result');
	const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
	if (!tab) {
		meta.textContent = '쿼리 실행 결과가 여기에 표시됩니다.';
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.replaceChildren();
		return;
	}
	if (tab.error) {
		meta.textContent = `오류`;
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.innerHTML = `<p class="form-error pad-sm"></p>`;
		qs('p', wrap).textContent = tab.error;
		return;
	}
	const res = tab.result;
	if (!res) return;
	if (res.kind === 'explain') {
		meta.textContent = '실행 계획 (EXPLAIN)';
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.replaceChildren();
		if (res.note) {
			const noteEl = document.createElement('p');
			noteEl.className = 'db-explain-note';
			noteEl.textContent = res.note;
			wrap.append(noteEl);
		}
		const pre = document.createElement('pre');
		pre.className = 'db-explain-pre';
		pre.textContent = res.text || '(실행 계획 출력 없음)';
		wrap.append(pre);
		return;
	}
	if (res.kind === 'update') {
		meta.textContent = `영향 행: ${res.affectedRows ?? 0} · ${res.durationMs}ms`;
		copyBtn.disabled = true;
		exportBtn.disabled = true;
		wrap.innerHTML = `<p class="pad-sm"></p>`;
		qs('p', wrap).textContent = res.messages?.join(' ') || '구문이 정상 실행되었습니다.';
		return;
	}
	meta.textContent = `${res.rowCount}행${res.truncated ? ' (제한 도달)' : ''} · ${res.durationMs}ms`;
	copyBtn.disabled = res.rows.length === 0;
	exportBtn.disabled = res.rows.length === 0;

	const table = document.createElement('table');
	table.className = 'data-table';
	const thead = document.createElement('thead');
	const hr = document.createElement('tr');
	const thNum = document.createElement('th');
	thNum.textContent = '#';
	thNum.style.width = '46px';
	hr.append(thNum);

	res.columns.forEach((col, colIdx) => {
		const th = document.createElement('th');
		th.style.position = 'sticky';
		const arrow = tab.sortCol === colIdx ? (tab.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
		th.textContent = col.name + arrow;
		th.addEventListener('click', () => {
			if (tab.sortCol === colIdx) tab.sortDir = tab.sortDir === 'asc' ? 'desc' : 'asc';
			else { tab.sortCol = colIdx; tab.sortDir = 'asc'; }
			renderActiveResultTab();
		});
		const resizer = document.createElement('span');
		resizer.className = 'col-resizer';
		resizer.addEventListener('click', e => e.stopPropagation());
		resizer.addEventListener('dblclick', e => { e.stopPropagation(); th.style.width = ''; });
		resizer.addEventListener('pointerdown', e => {
			e.stopPropagation();
			e.preventDefault();
			const startX = e.clientX;
			const startW = th.getBoundingClientRect().width;
			const onMove = ev => { th.style.width = `${Math.max(48, startW + (ev.clientX - startX))}px`; };
			const onUp = () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); };
			window.addEventListener('pointermove', onMove);
			window.addEventListener('pointerup', onUp);
		});
		th.append(resizer);
		hr.append(th);
	});
	thead.append(hr);

	const tbody = document.createElement('tbody');
	const sortedRows = getSortedRows(tab);
	sortedRows.forEach((row, idx) => {
		const tr = document.createElement('tr');
		if (tab.selectedRows.has(idx)) tr.classList.add('selected');
		const tdNum = document.createElement('td');
		tdNum.textContent = String(idx + 1);
		tdNum.className = 'muted';
		tr.append(tdNum);
		row.forEach((val, cIdx) => {
			const td = document.createElement('td');
			if (val === null) { td.textContent = 'NULL'; td.className = 'null-cell'; }
			else { td.textContent = String(val); td.title = String(val); }
			td.addEventListener('click', e => {
				if (e.ctrlKey || e.metaKey) {
					if (tab.selectedRows.has(idx)) tab.selectedRows.delete(idx);
					else tab.selectedRows.add(idx);
				} else {
					tab.selectedRows = new Set([idx]);
				}
				tab.selectedCell = val === null ? '' : String(val);
				renderActiveResultTab();
			});
			td.addEventListener('contextmenu', e => {
				e.preventDefault();
				e.stopPropagation();
				const delim = qs('#db-copy-delim').value.replace('\\t', '\t');
				const cellText = val === null ? '' : String(val);
				showContextMenu(e.clientX, e.clientY, [
					{ label: '셀 값 복사', onClick: () => { navigator.clipboard?.writeText(cellText); toast('셀 값을 복사했습니다.'); } },
					{ label: '행 복사', onClick: () => { navigator.clipboard?.writeText(row.map(v => v === null ? '' : String(v)).join(delim)); toast('행을 복사했습니다.'); } },
					{ label: '전체 결과 복사', onClick: () => copyActiveDbResult() }
				]);
			});
			tr.append(td);
		});
		tbody.append(tr);
	});
	table.append(thead, tbody);
	wrap.replaceChildren(table);
}

function copyActiveDbResult() {
	const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
	if (!tab?.result?.rows?.length) return;
	const delim = qs('#db-copy-delim').value.replace('\\t', '\t');
	const sorted = getSortedRows(tab);
	const rows = tab.selectedRows.size > 0 ? sorted.filter((_, idx) => tab.selectedRows.has(idx)) : sorted;
	const lines = [
		tab.result.columns.map(c => c.name).join(delim),
		...rows.map(r => r.map(v => v === null ? '' : String(v)).join(delim))
	];
	navigator.clipboard?.writeText(lines.join('\n'));
	toast(`${rows.length}행을 클립보드에 복사했습니다.`);
}

function renderDbHistory() {
	const host = qs('#db-history');
	host.replaceChildren();
	if (!state.dbconn.history.length) {
		host.innerHTML = '<p class="muted pad-sm">실행 이력이 없습니다.</p>';
		return;
	}
	state.dbconn.history.forEach((item, idx) => {
		const row = document.createElement('div');
		row.className = 'tree-row';
		row.innerHTML = `<span class="tree-icon">${SVG_ICONS.sql}</span><span class="tree-name"></span>`;
		qs('.tree-name', row).textContent = item.sql.replace(/\s+/g, ' ').trim();
		row.title = item.sql;
		row.addEventListener('click', () => {
			qs('#db-sql').value = item.sql;
			const tab = getActiveSqlTab();
			if (tab) tab.sql = item.sql;
			closeDrawer();
		});
		row.addEventListener('contextmenu', e => {
			e.preventDefault();
			e.stopPropagation();
			showContextMenu(e.clientX, e.clientY, [
				{ label: '편집기에 넣기', onClick: () => { qs('#db-sql').value = item.sql; } },
				{ label: '새 편집기로 열기', onClick: () => addSqlTab(item.sql) },
				{ label: 'SQL 복사', onClick: () => { navigator.clipboard?.writeText(item.sql); toast('SQL을 복사했습니다.'); } },
				'divider',
				{ label: '이력에서 삭제', danger: true, onClick: () => {
					state.dbconn.history.splice(idx, 1);
					localStorage.setItem('htools.db.history', JSON.stringify(state.dbconn.history));
					renderDbHistory();
				}}
			]);
		});
		host.append(row);
	});
}

async function testDbProfile(profileId) {
	try {
		const profile = state.dbconn.profiles.find(p => p.id === profileId);
		let res;
		if (profile?.useLocalBridge) {
			const decrypted = await resolveDbProfileForLocalBridge(profileId);
			res = await bridgeApi('/api/db/test', { method: 'POST', body: { profile: decrypted } });
		} else {
			res = await api('/api/dbconn/test', { method: 'POST', body: { profileId } });
		}
		toast(`연결 성공 (${res.durationMs}ms)`);
	} catch (err) {
		toast(`연결 실패: ${err.message}`);
	}
}

async function renameDbProfile(p) {
	const name = await openPromptModal({ title: '연결 이름 변경', label: '새 이름', value: p.name });
	if (!name || name === p.name) return;
	await api(`/api/dbconn/profiles/${encodeURIComponent(p.id)}`, { method: 'PUT', body: { ...p, name } });
	await loadDbProfiles();
}

async function deleteDbProfile(p) {
	const ok = await openConfirmModal({ title: '커넥션 삭제', message: `“${p.name}” DB 연결을 삭제할까요?`, confirmLabel: '삭제', danger: true });
	if (!ok) return;
	await api(`/api/dbconn/profiles/${encodeURIComponent(p.id)}`, { method: 'DELETE' });
	state.dbconn.connectedProfileIds.delete(p.id);
	state.dbconn.catalogs.delete(p.id);
	state.dbconn.expandedProfiles.delete(p.id);
	persistDbConnectionState();
	await loadDbProfiles();
}

function openDbProfileModal(existing = null, defaultFolder = '') {
	const isEdit = Boolean(existing && !existing._isDraft && existing.id);
	const targetFolder = isEdit ? (existing.folder ?? '') : (defaultFolder ?? existing?.folder ?? '');
	openModal(isEdit ? '커넥션 편집' : '커넥션 추가', (body, close) => {
		body.innerHTML = `
			<form class="stack-gap">
				<div class="field-row">
					<label class="field"><span>연결 이름</span><input name="name" required value="${existing?.name || ''}"></label>
					<label class="field"><span>DB 종류</span>
						<select name="dialect">
							<option value="mysql" ${existing?.dialect === 'mysql' ? 'selected' : ''}>MySQL</option>
							<option value="mariadb" ${existing?.dialect === 'mariadb' ? 'selected' : ''}>MariaDB</option>
							<option value="postgres" ${existing?.dialect === 'postgres' ? 'selected' : ''}>PostgreSQL</option>
							<option value="oracle" ${existing?.dialect === 'oracle' ? 'selected' : ''}>Oracle</option>
						</select>
					</label>
				</div>
				<div class="field-row">
					<label class="field"><span>호스트</span><input name="host" required value="${existing?.host || 'localhost'}"></label>
					<label class="field"><span>포트</span><input name="port" type="number" required value="${existing?.port || 3306}"></label>
				</div>
				<label class="field"><span>데이터베이스 / 서비스명</span><input name="database" value="${existing?.database || ''}"></label>
				<div class="field-row">
					<label class="field"><span>사용자</span><input name="user" value="${existing?.user || ''}"></label>
					<label class="field"><span>비밀번호 (암호화 저장${isEdit && existing?.hasPassword ? ' · 비워두면 유지' : ''})</span><input name="password" type="password" value="${existing?._isDraft ? (existing.password || '') : ''}" autocomplete="new-password"></label>
				</div>
				<div class="field-row">
					<label class="field"><span>환경</span>
						<select name="environment">
							<option value="development" ${(existing?.environment || 'development') === 'development' ? 'selected' : ''}>개발</option>
							<option value="staging" ${existing?.environment === 'staging' ? 'selected' : ''}>스테이징</option>
							<option value="production" ${existing?.environment === 'production' ? 'selected' : ''}>운영</option>
						</select>
					</label>
					<label class="field" style="justify-content:center">
						<span><input type="checkbox" name="readOnly" ${existing?.readOnly ? 'checked' : ''}> 읽기 전용</span>
					</label>
				</div>
				<label class="field">
					<span><input type="checkbox" name="useLocalBridge" ${existing?.useLocalBridge ? 'checked' : ''}> 내 PC(로컬 브리지 127.0.0.1)에서 연결 (사내망 · VPN · 로컬망)</span>
				</label>
				<div class="btn-row" style="justify-content:flex-end">
					<button type="button" class="btn" id="m-test">연결 테스트</button>
					<button type="button" class="btn" id="m-cancel">취소</button>
					<button type="submit" class="btn primary">암호화하여 저장</button>
				</div>
			</form>`;
		const form = qs('form', body);
		const readPayload = () => {
			const fd = new FormData(form);
			return {
				name: fd.get('name'),
				dialect: fd.get('dialect'),
				host: fd.get('host'),
				port: Number(fd.get('port')) || 3306,
				database: fd.get('database'),
				folder: targetFolder,
				user: fd.get('user'),
				password: fd.get('password'),
				environment: fd.get('environment'),
				readOnly: fd.get('readOnly') === 'on',
				useLocalBridge: fd.get('useLocalBridge') === 'on'
			};
		};
		qs('[name="dialect"]', body).addEventListener('change', e => {
			const defaults = { mysql: 3306, mariadb: 3306, postgres: 5432, oracle: 1521 };
			if (!isEdit) qs('[name="port"]', body).value = defaults[e.target.value] || 3306;
		});
		qs('#m-test', body).addEventListener('click', async () => {
			try {
				const payload = readPayload();
				let res;
				if (payload.useLocalBridge) {
					if (!state.localBridge.token) {
						openLocalBridgeSetupModal('내 PC(로컬 브리지)로 연결 테스트하려면 에이전트를 먼저 연결하세요.', { openWslAfter: false });
						return;
					}
					let testProfile = { ...payload };
					if (isEdit && !payload.password) {
						const stored = await resolveDbProfileForLocalBridge(existing.id);
						testProfile = { ...stored, ...payload, password: stored.password };
					}
					res = await bridgeApi('/api/db/test', { method: 'POST', body: { profile: testProfile } });
				} else {
					if (isEdit && !payload.password) payload.profileId = existing.id;
					res = await api('/api/dbconn/test', { method: 'POST', body: payload });
				}
				toast(`연결 성공 (${res.durationMs}ms)`);
			} catch (err) {
				toast(`연결 실패: ${err.message}`);
			}
		});
		qs('#m-cancel', body).addEventListener('click', close);
		form.addEventListener('submit', async e => {
			e.preventDefault();
			try {
				const payload = readPayload();
				if (isEdit) {
					await api(`/api/dbconn/profiles/${encodeURIComponent(existing.id)}`, { method: 'PUT', body: payload });
				} else {
					await api('/api/dbconn/profiles', { method: 'POST', body: payload });
				}
				close();
				await loadDbProfiles();
				toast('DB 연결 프로필을 암호화 파일에 저장했습니다.');
			} catch (err) {
				toast(err.message);
			}
		});
	});
}

// ═══════════════════════════════════════════════════════════════════════════
// SETTINGS
// ═══════════════════════════════════════════════════════════════════════════
function renderSettingsSqlList() {
	const list = qs('#settings-sql-list');
	const btnSel = qs('#btn-sql-clean-selected');
	if (!list) return;
	list.replaceChildren();
	if (btnSel) btnSel.disabled = settingsSqlSelectedIds.size === 0;
	if (!settingsSqlFilesCache.length) {
		list.innerHTML = '<p class="muted pad-sm" style="margin:0">저장된 SQL 파일이 없습니다.</p>';
		return;
	}
	for (const f of settingsSqlFilesCache) {
		const row = document.createElement('div');
		row.className = 'sql-manage-row';
		const cb = document.createElement('input');
		cb.type = 'checkbox';
		cb.checked = settingsSqlSelectedIds.has(f.id);
		cb.addEventListener('change', () => {
			if (cb.checked) settingsSqlSelectedIds.add(f.id);
			else settingsSqlSelectedIds.delete(f.id);
			if (btnSel) btnSel.disabled = settingsSqlSelectedIds.size === 0;
		});

		const main = document.createElement('div');
		main.className = 'sql-manage-main';
		const titleRow = document.createElement('div');
		titleRow.className = 'sql-manage-title';
		const strong = document.createElement('strong');
		strong.textContent = f.title;
		strong.title = f.fileName;
		titleRow.append(strong);
		if (f.isEmpty) {
			const badge = document.createElement('span');
			badge.className = 'sql-badge-empty';
			badge.textContent = '빈 파일';
			titleRow.append(badge);
		}
		const meta = document.createElement('div');
		meta.className = 'sql-manage-meta';
		const updatedStr = f.updatedAt ? new Date(f.updatedAt).toLocaleString('ko-KR') : '';
		meta.textContent = `${f.fileName} · ${formatSize(f.size)} · ${updatedStr}${f.preview ? ` — ${f.preview}` : ''}`;
		meta.title = meta.textContent;
		main.append(titleRow, meta);

		const delBtn = document.createElement('button');
		delBtn.type = 'button';
		delBtn.className = 'btn small danger';
		delBtn.textContent = '삭제';
		delBtn.addEventListener('click', () => void runSettingsSqlCleanup({ mode: 'ids', ids: [f.id] }, `“${f.title}” SQL 파일을 삭제할까요?`));

		row.append(cb, main, delBtn);
		list.append(row);
	}
}

async function loadSettingsSqlFiles() {
	try {
		const data = await api('/api/dbconn/sql-files');
		settingsSqlFilesCache = data.files || [];
		const validIds = new Set(settingsSqlFilesCache.map(f => f.id));
		for (const id of [...settingsSqlSelectedIds]) {
			if (!validIds.has(id)) settingsSqlSelectedIds.delete(id);
		}
		const summaryEl = qs('#settings-sql-summary');
		if (summaryEl) {
			summaryEl.textContent = `총 ${data.totalCount}개 파일 · ${formatSize(data.totalSize)} (빈 파일 ${data.emptyCount}개) · ${data.sqlDir}`;
		}
		renderSettingsSqlList();
	} catch { /* ignore while locked */ }
}

async function runSettingsSqlCleanup(payload, confirmMessage) {
	const ok = await openConfirmModal({
		title: 'SQL 파일 정리',
		message: confirmMessage,
		confirmLabel: '정리',
		danger: true
	});
	if (!ok) return;
	try {
		const res = await api('/api/dbconn/sql-files/cleanup', { method: 'POST', body: payload });
		settingsSqlSelectedIds.clear();
		toast(`${res.deletedCount}개 SQL 파일을 정리했습니다 (${formatSize(res.freedBytes)} 확보).`);
		await Promise.all([loadSettingsSqlFiles(), loadDbSqlFiles()]);
	} catch (err) {
		toast(`SQL 파일 정리 실패: ${err.message}`);
	}
}

async function loadSettingsInfo() {
	try {
		const [health, tokenRes] = await Promise.all([api('/api/health'), api('/api/auth/sync-token')]);
		qs('#settings-server-info').innerHTML = `
			<dt>서비스 포트</dt><dd>${health.port}</dd>
			<dt>Blob 경로</dt><dd>${health.blobDir}</dd>
			<dt>VSMM 메모</dt><dd>${health.vsmmDir}</dd>
			<dt>SQL 파일</dt><dd>${health.sqlDir || ''}</dd>
			<dt>암호화 볼트</dt><dd>${health.vaultDir}</dd>
			<dt>저장 방식</dt><dd>파일 기반 (DB 미사용, AES-256-GCM)</dd>`;
		qs('#settings-sync-token').value = tokenRes.syncToken || '';
		syncLocalBridgeSettingsUi();
		updatePwaInstallUi();
		await loadSettingsSqlFiles();
	} catch {
		// Ignore while locked
	}
}

// ═══════════════════════════════════════════════════════════════════════════
// EVENT WIRING
// ═══════════════════════════════════════════════════════════════════════════
function wireEvents() {
	// Suppress browser right-click menu outside text inputs; each pane supplies its own vs Hoon internal menu
	document.addEventListener('contextmenu', e => {
		const target = e.target instanceof Element ? e.target : null;
		if (target && target.matches('input, textarea, select')) {
			return;
		}
		e.preventDefault();
	});

	// Auth form
	qs('#auth-form').addEventListener('submit', async e => {
		e.preventDefault();
		const pw = qs('#auth-password').value;
		const confirmPw = qs('#auth-confirm').value;
		const errEl = qs('#auth-error');
		errEl.hidden = true;
		if (!state.auth.initialized && pw !== confirmPw) {
			errEl.textContent = '마스터 암호가 서로 일치하지 않습니다.';
			errEl.hidden = false;
			return;
		}
		try {
			await api(state.auth.initialized ? '/api/auth/unlock' : '/api/auth/setup', {
				method: 'POST',
				body: { masterPassword: pw }
			});
			await enterApp();
		} catch (err) {
			errEl.textContent = err.message;
			errEl.hidden = false;
		}
	});

	// Navigation & theme & lock
	qsa('[data-tab]').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
	qs('#btn-drawer-toggle').addEventListener('click', toggleDrawer);
	qs('#drawer-backdrop').addEventListener('click', closeDrawer);
	const toggleTheme = () => applyTheme(isLightThemeActive() ? 'dark' : 'light');
	qs('#btn-theme').addEventListener('click', toggleTheme);
	qs('#btn-theme-mobile').addEventListener('click', toggleTheme);

	const doLock = async () => {
		await api('/api/auth/lock', { method: 'POST' }).catch(() => undefined);
		if (state.localBridge.token) {
			await bridgeApi('/api/wsl/close', { method: 'POST', body: {} }).catch(() => undefined);
			await bridgeApi('/api/ssh/close', { method: 'POST', body: {} }).catch(() => undefined);
		}
		state.vssh.tabs.forEach(t => {
			try { t.ws?.close(); } catch { /* ignore */ }
			try { t.term?.dispose(); } catch { /* ignore */ }
		});
		state.vssh.tabs = [];
		state.vssh.layout = null;
		state.vssh.activePaneId = null;
		state.vssh.activeTabId = null;
		state.vssh.broadcastTabIds.clear();
		try { sessionStorage.removeItem(VSSH_SESSION_STORAGE_KEY); } catch { /* ignore */ }
		renderVsshWorkspace();
		showAuthScreen(true);
	};
	qs('#btn-lock').addEventListener('click', doLock);
	qs('#btn-lock-mobile').addEventListener('click', doLock);

	// Top-right layout controls (Sidebar toggle Ctrl+B, Bottom Panel toggle Ctrl+J)
	qsa('[data-layout-toggle="sidebar"]').forEach(btn => btn.addEventListener('click', toggleSidebar));
	qsa('[data-layout-toggle="panel"]').forEach(btn => btn.addEventListener('click', toggleBottomPanel));
	navigator.windowControlsOverlay?.addEventListener?.('geometrychange', () => {
		fitActiveSshTerminal();
		clampVsmmFloatingWindows();
	});

	// Splitters (Sidebar width + Bottom panel heights + Favorites section)
	initSidebarSplitters();
	initSftpColumnResizers();
	initLocalFsColumnResizers();
	initSftpDualSplitter();
	attachHorizontalSplitter(qs('#vsmm-fav-splitter'), qs('#vsmm-fav-section'), qs('#vsmm-sections'), { fromBottom: false, minPx: 54, defaultPx: 110, storageKey: 'htools.vsmm.favHeight' });
	attachHorizontalSplitter(qs('#vssh-panel-splitter'), qs('#vssh-sftp-panel'), qs('#vssh-split'), { fromBottom: true, minPx: 100, defaultPx: 260, storageKey: 'htools.vssh.panelHeight', onResize: fitActiveSshTerminal });
	attachHorizontalSplitter(qs('#db-panel-splitter'), qs('#db-results-panel'), qs('#db-split'), { fromBottom: true, minPx: 100, defaultPx: 260, storageKey: 'htools.dbconn.panelHeight' });

	// Automatically refit xterm on any container size change (eliminates bottom black gap)
	if (typeof ResizeObserver !== 'undefined') {
		const termRo = new ResizeObserver(() => fitActiveSshTerminal());
		termRo.observe(qs('#vssh-panes-root'));
	}

	// Focus-out -> Focus-in VSMM external change check (only triggers on real server rev change)
	window.addEventListener('pagehide', () => {
		const tab = getActiveSqlTab();
		if (tab?.dirty && tab.id) {
			tab.sql = qs('#db-sql').value;
			try {
				fetch(`/api/dbconn/sql-files/${encodeURIComponent(tab.id)}`, {
					method: 'PUT',
					credentials: 'include',
					keepalive: true,
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ sql: tab.sql, title: tab.title, profileId: tab.profileId ?? null })
				}).catch(() => undefined);
			} catch { /* ignore */ }
		}
	});
	window.addEventListener('blur', () => { state.vsmm.wasBlurred = true; });
	window.addEventListener('focus', () => {
		void refreshVsmmReminders();
		if (state.vsmm.wasBlurred) {
			state.vsmm.wasBlurred = false;
			void checkVsmmExternalChangesOnFocus();
		}
	});
	document.addEventListener('visibilitychange', () => {
		if (!document.hidden) void refreshVsmmReminders();
		if (document.hidden) state.vsmm.wasBlurred = true;
		else if (state.vsmm.wasBlurred) {
			state.vsmm.wasBlurred = false;
			void checkVsmmExternalChangesOnFocus();
		}
	});
	vsmmReminderChannel?.addEventListener('message', () => void refreshVsmmReminders());
	navigator.serviceWorker?.addEventListener('message', event => {
		if (event.data?.type === 'vsmm-reminder-open' && typeof event.data.uid === 'string') {
			if (state.auth.unlocked) {
				void openRemindedVsmmNote(event.data.uid);
			} else {
				const url = new URL(location.href);
				url.searchParams.set('reminder', event.data.uid);
				history.replaceState(history.state, '', url);
			}
		}
	});

	// Modal (draggable, never closes on outside click) & Context menu dismiss + Esc close
	initModalDragging();
	qs('#modal-close').addEventListener('click', closeModal);
	document.addEventListener('click', hideContextMenu);
	window.addEventListener('resize', () => {
		fitActiveSshTerminal();
		if (!qs('#modal-backdrop').hidden) applyModalPosition();
	});

	// Global keyboard shortcuts matching vs Hoon
	window.addEventListener('keydown', e => {
		if (e.key === 'Escape') {
			if (!qs('#context-menu').hidden) { hideContextMenu(); return; }
			if (!qs('#modal-backdrop').hidden) { closeModal(); return; }
		}
		const target = e.target instanceof Element ? e.target : null;
		const inEditable = target && (target.matches('input, textarea, select') || Boolean(target.closest('[contenteditable="true"]')));

		if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey) {
			if (e.key.toLowerCase() === 'b' && !inEditable) { e.preventDefault(); toggleSidebar(); return; }
			if (e.key.toLowerCase() === 'j' && !inEditable) { e.preventDefault(); toggleBottomPanel(); return; }
		}
		if (inEditable) return;

		if (activeTab === 'vsmm' && !state.vsmm.inlineEdit) {
			const selId = state.vsmm.selectedId || state.vsmm.activeNote?.id;
			const item = selId ? state.vsmm.noteById.get(selId) : null;
			if (e.key === 'F2' && item) { e.preventDefault(); beginVsmmInline('rename', item.id); }
			else if (e.key === 'Delete' && item) { e.preventDefault(); void deleteVsmmNote(item); }
			else if (e.key === 'F5') { e.preventDefault(); void loadVsmmTree(); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && item) { e.preventDefault(); void duplicateVsmmNotes([item.id]); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && item) { e.preventDefault(); state.vsmm.clipboard = { mode: 'copy', ids: [item.id] }; renderVsmmTree(); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'x' && item) { e.preventDefault(); state.vsmm.clipboard = { mode: 'cut', ids: [item.id] }; renderVsmmTree(); }
			else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && state.vsmm.clipboard) { e.preventDefault(); void pasteVsmmNotes(e.shiftKey ? null : (item?.id ?? null)); }
		} else if (activeTab === 'vssh' && document.activeElement === qs('#vssh-tree')) {
			if (e.key === 'Enter' && state.vssh.selectedSessionId) {
				const s = state.vssh.sessions.find(x => x.id === state.vssh.selectedSessionId);
				if (s) { e.preventDefault(); connectSshSession(s); }
			}
		} else if (activeTab === 'vssh' && state.vssh.sftpVisible && document.activeElement === qs('#sftp-list') && !state.vssh.sftpRenamingPath) {
			const visible = getSortedVisibleSftpEntries();
			const selectedEntries = visible.filter(v => state.vssh.sftpSelectedPaths.has(v.path));
			const ctx = getActiveSftpSession();
			if (e.key === 'F5') { e.preventDefault(); void loadSftpDir(qs('#sftp-path').value); }
			else if (e.key === 'Backspace' && ctx) { e.preventDefault(); void loadSftpDir(parentPosixPath(getCurrentSftpPath(ctx.sessionId))); }
			else if (e.key === 'F2' && selectedEntries.length === 1) { e.preventDefault(); beginSftpInlineRename(selectedEntries[0]); }
			else if (e.key === 'Delete' && selectedEntries.length) { e.preventDefault(); void deleteSftpEntries(selectedEntries); }
			else if (e.key === 'Enter' && selectedEntries.length === 1 && ctx) {
				e.preventDefault();
				const item = selectedEntries[0];
				if (item.isDirectory) void loadSftpDir(item.path);
				else void openRemoteFileInMainPanel(ctx, item);
			} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				state.vssh.sftpSelectedPaths = new Set(visible.map(v => v.path));
				renderSftpEntries();
			}
		} else if (activeTab === 'vssh' && state.vssh.sftpVisible && document.activeElement === qs('#local-fs-list') && !state.vssh.localRenamingPath) {
			const visible = getSortedVisibleLocalEntries();
			const selectedEntries = visible.filter(v => state.vssh.localSelectedPaths.has(v.path));
			if (e.key === 'F5') { e.preventDefault(); void loadLocalFsDir(state.vssh.localPath); }
			else if (e.key === 'Backspace' && state.vssh.localParentPath) { e.preventDefault(); void loadLocalFsDir(state.vssh.localParentPath); }
			else if (e.key === 'F2' && selectedEntries.length === 1) { e.preventDefault(); beginLocalFsInlineRename(selectedEntries[0]); }
			else if (e.key === 'Delete' && selectedEntries.length) { e.preventDefault(); void deleteLocalFsEntries(selectedEntries); }
			else if (e.key === 'Enter' && selectedEntries.length === 1) {
				e.preventDefault();
				const item = selectedEntries[0];
				if (item.isDirectory) void loadLocalFsDir(item.path);
				else void openLocalFileInMainPanel(item);
			} else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				state.vssh.localSelectedPaths = new Set(visible.map(v => v.path));
				renderLocalFsEntries();
			}
		} else if (activeTab === 'dbconn' && document.activeElement === qs('#db-result-wrap')) {
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
				e.preventDefault();
				const tab = state.dbconn.resultTabs.find(t => t.id === state.dbconn.activeResultTabId);
				if (tab?.result?.rows) {
					tab.selectedRows = new Set(tab.result.rows.map((_, i) => i));
					renderActiveResultTab();
				}
			}
		}
	});

	// ── VSMM events ───────────────────────────────────────────────────────
	qs('#vsmm-new-md').addEventListener('click', () => beginVsmmInline('newNote', '', 'markdown'));
	qs('#vsmm-new-txt').addEventListener('click', () => beginVsmmInline('newNote', '', 'text'));
	qs('#vsmm-empty-new').addEventListener('click', () => beginVsmmInline('newNote', '', 'markdown'));
	qs('#vsmm-reload-all').addEventListener('click', () => void reloadVsmmNote(state.vsmm.activeNote?.id));
	const vsmmEditorArea = qs('#view-vsmm .editor-area');
	if (vsmmEditorArea && typeof ResizeObserver === 'function') {
		new ResizeObserver(() => clampVsmmFloatingWindows()).observe(vsmmEditorArea);
	}
	window.addEventListener('resize', clampVsmmFloatingWindows);
	qs('#vsmm-open-converter').addEventListener('click', openConverterPage);
	qs('#vsmm-search').addEventListener('input', e => { state.vsmm.search = e.target.value; renderVsmmTree(); });
	qs('#vsmm-sort').addEventListener('change', e => {
		const [by, direction] = e.target.value.split(':');
		state.vsmm.sort = { by, direction };
		void loadVsmmTree();
	});
	qs('#vsmm-tree').addEventListener('dblclick', e => {
		if (!(e.target instanceof Element) || e.target.closest('.tree-row, form, button')) return;
		beginVsmmInline('newNote', '', 'markdown');
	});
	qs('#vsmm-tree').addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		e.preventDefault();
		e.stopPropagation();
		openVsmmRootMenu(e.clientX, e.clientY);
	});
	qsa('.drop-root-zone').forEach(zone => {
		zone.addEventListener('dragover', e => {
			if (!state.vsmm.draggingId) return;
			if (e.target instanceof Element && e.target.closest('.tree-row')) return;
			e.preventDefault();
			zone.classList.add('drop-target');
		});
		zone.addEventListener('dragleave', () => zone.classList.remove('drop-target'));
		zone.addEventListener('drop', async e => {
			zone.classList.remove('drop-target');
			if (!state.vsmm.draggingId) return;
			if (e.target instanceof Element && e.target.closest('.tree-row')) return;
			e.preventDefault();
			const srcId = state.vsmm.draggingId;
			state.vsmm.draggingId = null;
			await api('/api/vsmm/notes/move', { method: 'POST', body: { ids: [srcId], targetParent: null } });
			await loadVsmmTree();
		});
	});

	// ── Template Converter Page events ────────────────────────────────────
	qs('#conv-source').addEventListener('change', e => { state.vsmm.converter.source = e.target.value; syncConverterUi(); void runConverter(); });
	qs('#conv-target').addEventListener('change', e => { state.vsmm.converter.target = e.target.value; syncConverterUi(); void runConverter(); });
	qs('#conv-swap').addEventListener('click', () => {
		const c = state.vsmm.converter;
		const prevSource = c.source;
		c.source = c.target;
		c.target = prevSource;
		qs('#conv-input').value = c.output;
		syncConverterUi();
		void runConverter();
	});
	qs('#conv-preserve-ascii').addEventListener('change', e => { state.vsmm.converter.preserveAscii = e.target.checked; void runConverter(); });
	qsa('[data-conv-view]').forEach(btn => btn.addEventListener('click', () => {
		state.vsmm.converter.viewMode = btn.dataset.convView;
		syncConverterUi();
	}));
	qs('#conv-input').addEventListener('input', () => void runConverter());
	qs('#conv-copy').addEventListener('click', () => {
		void copyTextToClipboard(state.vsmm.converter.output);
		toast('변환 결과를 클립보드에 복사했습니다.');
	});
	qs('#conv-save').addEventListener('click', async () => {
		const c = state.vsmm.converter;
		const isMd = c.target === 'md';
		const name = defaultTimestampName(isMd ? 'markdown' : 'text').replace(/\.(?:md|txt)$/, '');
		const created = await api('/api/vsmm/notes', {
			method: 'POST',
			body: { name, format: isMd ? 'markdown' : 'text', content: c.output }
		});
		await loadVsmmTree();
		await openVsmmNote(created.id);
		toast('변환 결과를 새 노트로 저장했습니다.');
	});
	qs('#conv-clear').addEventListener('click', () => { qs('#conv-input').value = ''; void runConverter(); });
	qs('#conv-close').addEventListener('click', showVsmmNoteStage);

	// ── VSsh, Remote File Editor & SFTP Explorer events ───────────────────
	qs('#vssh-add-session').addEventListener('click', () => openSshSessionModal(null, state.vssh.selectedFolderId || null));
	qs('#vssh-empty-add').addEventListener('click', () => openSshSessionModal(null, state.vssh.selectedFolderId || null));
	qs('#vssh-add-folder').addEventListener('click', () => void promptNewSshFolder(state.vssh.selectedFolderId || null));
	qs('#vssh-refresh-tree').addEventListener('click', () => void loadVsshTree().then(() => syncLocalWslSessionsIntoTree()));
	qs('#vssh-search').addEventListener('input', e => { state.vssh.search = e.target.value; renderVsshTree(); });
	const vsshTreeEl = qs('#vssh-tree');
	vsshTreeEl.addEventListener('click', e => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		if (state.vssh.selectedFolderId || state.vssh.selectedSessionId) {
			state.vssh.selectedFolderId = null;
			state.vssh.selectedSessionId = null;
			renderVsshTree();
		}
	});
	const vsshRootDropZones = [vsshTreeEl, qs('#view-vssh .sidebar-title-bar')].filter(Boolean);
	for (const zone of vsshRootDropZones) {
		zone.addEventListener('dragover', e => {
			if (!state.vssh.draggingTreeItem) return;
			if (zone === vsshTreeEl && e.target instanceof Element && e.target.closest('.tree-row[data-vssh-folder-id]')) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = 'move';
			qsa('#view-vssh .drop-target').forEach(el => { if (el !== zone) el.classList.remove('drop-target'); });
			zone.classList.add('drop-target');
		});
		zone.addEventListener('dragleave', e => {
			if (e.target === zone) zone.classList.remove('drop-target');
		});
		zone.addEventListener('drop', e => {
			if (!state.vssh.draggingTreeItem) return;
			if (zone === vsshTreeEl && e.target instanceof Element && e.target.closest('.tree-row[data-vssh-folder-id]')) return;
			e.preventDefault();
			const dragging = state.vssh.draggingTreeItem;
			state.vssh.draggingTreeItem = null;
			qsa('#view-vssh .drop-target').forEach(el => el.classList.remove('drop-target'));
			void moveVsshTreeItem(dragging, null);
		});
	}
	vsshTreeEl.addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		e.preventDefault();
		e.stopPropagation();
		const items = [
			{ label: '새 세션 추가', onClick: () => openSshSessionModal() },
			{ label: '새 폴더', onClick: () => void promptNewSshFolder(null) }
		];
		if (state.vssh.clipboard?.session) items.push({ label: '세션 붙여넣기', onClick: () => void pasteSshSession(null) });
		items.push('divider', { label: '세션 목록 새로고침', onClick: () => void loadVsshTree() });
		showContextMenu(e.clientX, e.clientY, items);
	});
	qs('#sftp-close-panel').addEventListener('click', () => setSftpPanelVisible(false));
	qsa('#vssh-mobile-keys [data-seq]').forEach(btn => {
		btn.addEventListener('click', () => {
			const tab = getVsshTabById(state.vssh.activeTabId);
			if (!tab || tab.kind !== 'ssh') return;
			const seq = btn.dataset.seq.replace(/\\x([0-9a-fA-F]{2})/g, (_m, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\t/g, '\t');
			sendInputToTerminalTab(tab, seq);
			tab.term?.focus();
		});
	});
	qs('#vssh-paste-btn').addEventListener('click', async () => {
		const tab = getVsshTabById(state.vssh.activeTabId);
		if (!tab || tab.kind !== 'ssh') return;
		await pasteClipboardIntoTerminalTab(tab);
		tab.term?.focus();
	});
	qs('#sftp-toggle-local').addEventListener('click', () => {
		if (!state.localBridge.token) {
			openLocalBridgeSetupModal('내 PC 로컬 탐색기를 열려면 로컬 브리지(127.0.0.1:3081)를 먼저 연결하세요.', {
				openWslAfter: false,
				onConnected: () => {
					state.vssh.localPaneVisible = true;
					localStorage.setItem('htools.sftp.localVisible', '1');
					syncLocalSftpPaneVisibility(true);
				}
			});
			return;
		}
		state.vssh.localPaneVisible = !state.vssh.localPaneVisible;
		localStorage.setItem('htools.sftp.localVisible', state.vssh.localPaneVisible ? '1' : '0');
		syncLocalSftpPaneVisibility(true);
	});
	qs('#sftp-toggle-hidden').addEventListener('click', e => {
		state.vssh.sftpShowHidden = !state.vssh.sftpShowHidden;
		e.currentTarget.classList.toggle('active', state.vssh.sftpShowHidden);
		renderSftpEntries();
		if (isLocalSftpPaneShown()) renderLocalFsEntries();
	});
	qs('#sftp-up').addEventListener('click', () => {
		const cur = qs('#sftp-path').value || '/';
		void loadSftpDir(parentPosixPath(cur));
	});
	qs('#sftp-path').addEventListener('keydown', e => { if (e.key === 'Enter') void loadSftpDir(qs('#sftp-path').value); });
	qs('#sftp-refresh').addEventListener('click', () => {
		void loadSftpDir(qs('#sftp-path').value);
		if (isLocalSftpPaneShown()) void loadLocalFsDir(state.vssh.localPath);
	});
	qs('#sftp-mkdir').addEventListener('click', () => void createSftpFolderInline());

	// Local PC Explorer events
	qs('#local-fs-up').addEventListener('click', () => {
		if (state.vssh.localParentPath) void loadLocalFsDir(state.vssh.localParentPath);
	});
	qs('#local-fs-path').addEventListener('keydown', e => { if (e.key === 'Enter') void loadLocalFsDir(qs('#local-fs-path').value); });
	qs('#local-fs-mkdir').addEventListener('click', () => void createLocalFsFolderInline());
	qs('#local-fs-refresh').addEventListener('click', () => void loadLocalFsDir(state.vssh.localPath));
	qs('#local-fs-open-explorer').addEventListener('click', () => {
		const targetPath = qs('#local-fs-path').value.trim() || state.vssh.localPath || '.';
		void bridgeApi('/api/local-fs/open-explorer', { method: 'POST', body: { path: targetPath } }).catch(err => toast(err.message));
	});
	qsa('#local-fs-cols [data-local-sort]').forEach(col => {
		col.addEventListener('click', () => {
			const by = col.dataset.localSort;
			if (state.vssh.localSort.by === by) {
				state.vssh.localSort.direction = state.vssh.localSort.direction === 'asc' ? 'desc' : 'asc';
			} else {
				state.vssh.localSort = { by, direction: 'asc' };
			}
			renderLocalFsEntries();
		});
	});
	qs('#local-fs-list').addEventListener('dragover', e => {
		if (state.vssh.sftpDraggingPaths.length) {
			e.preventDefault();
			qs('#local-fs-list').classList.add('drop-target');
		}
	});
	qs('#local-fs-list').addEventListener('dragleave', e => {
		if (e.target === qs('#local-fs-list')) qs('#local-fs-list').classList.remove('drop-target');
	});
	qs('#local-fs-list').addEventListener('drop', async e => {
		qs('#local-fs-list').classList.remove('drop-target');
		if (!state.vssh.sftpDraggingPaths.length) return;
		e.preventDefault();
		const ctx = getActiveSftpSession();
		const paths = [...state.vssh.sftpDraggingPaths];
		state.vssh.sftpDraggingPaths = [];
		await downloadRemotePathsToLocalDir(ctx, paths, state.vssh.localPath);
	});
	qs('#local-fs-list').addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.sftp-row')) return;
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: 'OS 파일 탐색기에서 열기', onClick: () => void bridgeApi('/api/local-fs/open-explorer', { method: 'POST', body: { path: state.vssh.localPath || '.' } }).catch(err => toast(err.message)) },
			{ label: '새 폴더', onClick: () => void createLocalFsFolderInline() },
			{ label: '새로고침', shortcut: 'F5', onClick: () => void loadLocalFsDir(state.vssh.localPath) }
		]);
	});
	qsa('#sftp-cols [data-sftp-sort]').forEach(col => {
		col.addEventListener('click', () => {
			const by = col.dataset.sftpSort;
			if (state.vssh.sftpSort.by === by) {
				state.vssh.sftpSort.direction = state.vssh.sftpSort.direction === 'asc' ? 'desc' : 'asc';
			} else {
				state.vssh.sftpSort = { by, direction: 'asc' };
			}
			renderSftpEntries();
		});
	});
	qs('#sftp-list').addEventListener('dragover', e => {
		if (state.vssh.localDraggingPaths.length || e.dataTransfer?.types?.includes('Files')) {
			e.preventDefault();
			qs('#sftp-list').classList.add('drop-target');
		}
	});
	qs('#sftp-list').addEventListener('dragleave', e => {
		if (e.target === qs('#sftp-list')) qs('#sftp-list').classList.remove('drop-target');
	});
	qs('#sftp-list').addEventListener('drop', async e => {
		qs('#sftp-list').classList.remove('drop-target');
		const ctx = getActiveSftpSession();
		if (!ctx) return;
		if (state.vssh.localDraggingPaths.length) {
			e.preventDefault();
			const localPaths = [...state.vssh.localDraggingPaths];
			state.vssh.localDraggingPaths = [];
			await uploadLocalPathsToRemoteDir(ctx, localPaths, getCurrentSftpPath(ctx.sessionId));
			return;
		}
		if (!e.dataTransfer?.files?.length) return;
		e.preventDefault();
		try {
			await uploadFilesToRemoteDir(ctx, getCurrentSftpPath(ctx.sessionId), e.dataTransfer.files);
		} catch (err) {
			toast(err.message);
		}
	});
	qs('#sftp-list').addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.sftp-row')) return;
		e.preventDefault();
		e.stopPropagation();
		showContextMenu(e.clientX, e.clientY, [
			{ label: '새 폴더', onClick: () => void createSftpFolderInline() },
			{ label: '새로고침', shortcut: 'F5', onClick: () => void loadSftpDir(qs('#sftp-path').value) }
		]);
	});
	qs('#sftp-upload-input').addEventListener('change', async e => {
		const ctx = getActiveSftpSession();
		const files = e.target.files;
		if (!ctx || !files?.length) return;
		try {
			await uploadFilesToRemoteDir(ctx, getCurrentSftpPath(ctx.sessionId), files);
		} catch (err) {
			toast(err.message);
		} finally {
			e.target.value = '';
		}
	});

	// ── DBConn events ─────────────────────────────────────────────────────
	qs('#db-add-profile').addEventListener('click', () => openDbProfileModal(null, state.dbconn.selectedFolder || ''));
	qs('#db-add-url').addEventListener('click', () => openDbUrlModal(state.dbconn.selectedFolder || ''));
	qs('#db-add-folder').addEventListener('click', async () => {
		const prefix = state.dbconn.selectedFolder ? `${state.dbconn.selectedFolder}/` : '';
		const input = await openPromptModal({ title: '폴더 추가', label: '폴더 이름', placeholder: prefix ? '하위 폴더' : '운영' });
		if (!input) return;
		const folder = prefix && !input.includes('/') ? `${prefix}${input}` : input;
		await api('/api/dbconn/folders', { method: 'POST', body: { folder } });
		await loadDbProfiles();
	});
	qs('#db-refresh-tree').addEventListener('click', async () => {
		const connectedIds = [...state.dbconn.connectedProfileIds];
		state.dbconn.catalogs.clear();
		state.dbconn.columnsCache.clear();
		await loadDbProfiles();
		for (const id of connectedIds) {
			const p = state.dbconn.profiles.find(x => x.id === id);
			if (p) await connectDbProfile(p, { expand: state.dbconn.expandedProfiles.has(id), forceReload: true, selectActive: id === state.dbconn.activeProfileId });
		}
	});
	const dbProfilesEl = qs('#db-profiles');
	dbProfilesEl.addEventListener('click', e => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		if (state.dbconn.selectedFolder || state.dbconn.selectedObjects.size) {
			state.dbconn.selectedFolder = '';
			state.dbconn.selectedObjects.clear();
			state.dbconn.lastSelectedObjectKey = null;
			renderDbProfiles();
		}
	});
	dbProfilesEl.addEventListener('keydown', e => {
		if (e.key === 'Escape' && state.dbconn.selectedObjects.size) {
			state.dbconn.selectedObjects.clear();
			state.dbconn.lastSelectedObjectKey = null;
			renderDbProfiles();
		} else if (e.key === 'Delete' && state.dbconn.selectedObjects.size) {
			e.preventDefault();
			const selected = [...state.dbconn.selectedObjects.values()];
			const profile = state.dbconn.profiles.find(p => p.id === selected[0]?.profileId);
			if (profile) void dropDbObjectsWithConfirm(profile, selected);
		}
	});
	const dbRootDropZones = [dbProfilesEl, qs('.db-conn-section .section-header-row')].filter(Boolean);
	for (const zone of dbRootDropZones) {
		zone.addEventListener('dragover', e => {
			if (!state.dbconn.draggingTreeItem) return;
			if (zone === dbProfilesEl && e.target instanceof Element && e.target.closest('.tree-row[data-db-folder]')) return;
			e.preventDefault();
			e.dataTransfer.dropEffect = 'move';
			qsa('#view-dbconn .drop-target').forEach(el => { if (el !== zone) el.classList.remove('drop-target'); });
			zone.classList.add('drop-target');
		});
		zone.addEventListener('dragleave', e => {
			if (e.target === zone) zone.classList.remove('drop-target');
		});
		zone.addEventListener('drop', e => {
			if (!state.dbconn.draggingTreeItem) return;
			if (zone === dbProfilesEl && e.target instanceof Element && e.target.closest('.tree-row[data-db-folder]')) return;
			e.preventDefault();
			const dragging = state.dbconn.draggingTreeItem;
			state.dbconn.draggingTreeItem = null;
			qsa('#view-dbconn .drop-target').forEach(el => el.classList.remove('drop-target'));
			void moveDbTreeItem(dragging, '');
		});
	}
	dbProfilesEl.addEventListener('contextmenu', e => {
		if (e.target instanceof Element && e.target.closest('.tree-row')) return;
		e.preventDefault();
		e.stopPropagation();
		const items = [
			{ label: '커넥션 추가', onClick: () => openDbProfileModal() },
			{ label: '새로고침', onClick: () => void loadDbProfiles() }
		];
		if (state.dbconn.clipboardProfile) {
			items.push({ label: '연결 붙여넣기', onClick: async () => {
				const src = state.dbconn.clipboardProfile;
				await api('/api/dbconn/profiles', { method: 'POST', body: { ...src, name: `${src.name} 복사본` } });
				await loadDbProfiles();
			}});
		}
		showContextMenu(e.clientX, e.clientY, items);
	});
	qs('#db-search').addEventListener('input', e => {
		state.dbconn.search = e.target.value;
		renderDbProfiles();
	});
	qs('#db-history-toggle').addEventListener('click', e => {
		if (e.target instanceof Element && e.target.closest('#db-clear-history')) return;
		qs('#db-history-section').classList.toggle('collapsed');
	});
	qs('#db-clear-history').addEventListener('click', async () => {
		const ok = await openConfirmModal({ title: '쿼리 이력 지우기', message: '저장된 모든 쿼리 실행 이력을 지울까요?', confirmLabel: '지우기', danger: true });
		if (!ok) return;
		state.dbconn.history = [];
		localStorage.setItem('htools.db.history', '[]');
		renderDbHistory();
	});
	qs('#db-new-tab').addEventListener('click', () => void addSqlTab());
	qs('#db-conn-picker-btn').addEventListener('click', e => {
		e.stopPropagation();
		if (!state.dbconn.profiles.length) {
			openStatusbarPickerMenu(e.currentTarget, '데이터베이스 연결', [
				{ label: '+ 새 커넥션 추가', selected: false, onSelect: () => openDbProfileModal(null, state.dbconn.selectedFolder || '') }
			]);
			return;
		}
		const currentId = getActiveDbProfileId();
		const pickerItems = state.dbconn.profiles.map(p => {
			const isConn = state.dbconn.connectedProfileIds.has(p.id);
			const envPrefix = p.environment === 'production' ? '[운영] ' : (p.environment === 'staging' ? '[스테이징] ' : '');
			return {
				label: `${envPrefix}${p.name}${p.useLocalBridge ? ' [로컬]' : ''}${p.readOnly ? ' [RO]' : ''}`,
				sub: isConn ? '연결됨' : '클릭하여 연결',
				iconSrc: dbDialectIconPath(p, isConn),
				selected: isConn && p.id === currentId,
				onSelect: () => {
					if (isConn) {
						syncDbConnectionSelector(p.id);
						const tab = getActiveSqlTab();
						if (tab) scheduleSaveSqlTab(tab);
						persistDbConnectionState();
						renderDbProfiles();
					} else {
						void connectDbProfile(p, { expand: true, forceReload: false });
					}
				}
			};
		});
		const activeProfile = state.dbconn.profiles.find(p => p.id === currentId);
		if (activeProfile) {
			pickerItems.push({
				label: `연결 해제 (${activeProfile.name})`,
				sub: '',
				selected: false,
				onSelect: () => disconnectDbProfile(activeProfile)
			});
		}
		openStatusbarPickerMenu(e.currentTarget, '활성 DB 연결 선택', pickerItems);
	});
	qs('#db-rows-picker-btn').addEventListener('click', e => {
		e.stopPropagation();
		openStatusbarPickerMenu(e.currentTarget, '결과 최대 행 수', DB_ROW_LIMIT_OPTIONS.map(n => ({
			label: `${n.toLocaleString()}행`,
			selected: state.dbconn.maxRows === n,
			onSelect: () => {
				state.dbconn.maxRows = n;
				localStorage.setItem('htools.db.maxRows', String(n));
				syncDbRowsIndicator();
			}
		})));
	});
	document.addEventListener('click', e => {
		if (!activeStatusbarPickerBtn) return;
		if (e.target instanceof Element && (e.target.closest('#statusbar-picker-menu') || e.target.closest('#statusbar-db-controls'))) return;
		closeStatusbarPickerMenu();
	});
	document.addEventListener('keydown', e => {
		if (e.key === 'Escape' && activeStatusbarPickerBtn) closeStatusbarPickerMenu();
	});
	qs('#db-run-stmt').addEventListener('click', () => void executeSql());
	qs('#db-run-all').addEventListener('click', () => {
		const ta = qs('#db-sql');
		const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
		void executeSql(sel || ta.value.trim());
	});
	qs('#db-explain-stmt').addEventListener('click', () => void runExplainSql(false));
	qs('#db-sql').addEventListener('contextmenu', e => {
		e.preventDefault();
		e.stopPropagation();
		const hasConn = Boolean(getActiveDbProfileId());
		showContextMenu(e.clientX, e.clientY, [
			{ label: '커서 위치 쿼리 실행', shortcut: 'Ctrl+Enter', disabled: !hasConn, onClick: () => void executeSql() },
			{ label: '전체(또는 선택) 실행', shortcut: 'Ctrl+Shift+Enter', disabled: !hasConn, onClick: () => {
				const ta = qs('#db-sql');
				const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
				void executeSql(sel || ta.value.trim());
			}},
			'divider',
			{ label: '실행 계획 보기 (EXPLAIN)', disabled: !hasConn, onClick: () => void runExplainSql(false) },
			{ label: '실행 계획 측정 (EXPLAIN ANALYZE)', disabled: !hasConn, onClick: () => void runExplainSql(true) },
			'divider',
			{ label: 'SQL 자동완성', shortcut: 'Ctrl+Space', onClick: () => { qs('#db-sql').focus(); void openSqlAutocomplete({ explicit: true }); } },
			{ label: '서버에 저장', shortcut: 'Ctrl+S', onClick: () => {
				const tab = getActiveSqlTab();
				if (tab) { tab.sql = qs('#db-sql').value; void flushSaveSqlTab(tab, true); }
			}}
		]);
	});
	qs('#db-close-results').addEventListener('click', () => setDbResultsVisible(false));
	qs('#db-sql').addEventListener('input', () => {
		const tab = getActiveSqlTab();
		if (tab) {
			tab.sql = qs('#db-sql').value;
			scheduleSaveSqlTab(tab);
			renderDbSqlTabs();
		}
		if (sqlSuggest.open) {
			void openSqlAutocomplete({ explicit: false });
		}
	});
	qs('#db-sql').addEventListener('blur', () => {
		setTimeout(() => closeSqlAutocomplete(), 120);
	});
	qs('#db-sql').addEventListener('scroll', () => {
		if (sqlSuggest.open) closeSqlAutocomplete();
	});
	qs('#db-sql').addEventListener('keydown', e => {
		if ((e.ctrlKey || e.metaKey) && (e.code === 'Space' || e.key === ' ')) {
			e.preventDefault();
			void openSqlAutocomplete({ explicit: true });
			return;
		}
		if (sqlSuggest.open) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				sqlSuggest.activeIndex = (sqlSuggest.activeIndex + 1) % sqlSuggest.items.length;
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				sqlSuggest.activeIndex = (sqlSuggest.activeIndex - 1 + sqlSuggest.items.length) % sqlSuggest.items.length;
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'PageDown') {
				e.preventDefault();
				sqlSuggest.activeIndex = Math.min(sqlSuggest.items.length - 1, sqlSuggest.activeIndex + 6);
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'PageUp') {
				e.preventDefault();
				sqlSuggest.activeIndex = Math.max(0, sqlSuggest.activeIndex - 6);
				renderSqlSuggestPopup();
				return;
			}
			if (e.key === 'Enter' || e.key === 'Tab') {
				e.preventDefault();
				acceptSqlSuggestion(sqlSuggest.activeIndex);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				closeSqlAutocomplete();
				return;
			}
		}
		if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
			e.preventDefault();
			const tab = getActiveSqlTab();
			if (tab) {
				tab.sql = qs('#db-sql').value;
				void flushSaveSqlTab(tab, true);
			}
		} else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
			e.preventDefault();
			closeSqlAutocomplete();
			if (e.shiftKey) {
				const ta = qs('#db-sql');
				const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
				void executeSql(sel || ta.value.trim());
			} else {
				void executeSql();
			}
		}
	});
	qs('#db-copy-result').addEventListener('click', copyActiveDbResult);
	qs('#db-export-result').addEventListener('click', e => {
		e.stopPropagation();
		const r = e.currentTarget.getBoundingClientRect();
		showContextMenu(r.left, r.bottom + 4, [
			{ label: 'CSV 파일로 내보내기 (.csv)', onClick: () => exportActiveDbResult('csv') },
			{ label: 'JSON 파일로 내보내기 (.json)', onClick: () => exportActiveDbResult('json') }
		]);
	});

	// ── Settings events ───────────────────────────────────────────────────
	qs('#btn-sql-refresh').addEventListener('click', () => void loadSettingsSqlFiles());
	qs('#btn-sql-clean-empty').addEventListener('click', () => void runSettingsSqlCleanup({ mode: 'empty' }, '내용이 비어 있는 모든 SQL 파일을 서버에서 삭제할까요?'));
	qs('#btn-sql-clean-7d').addEventListener('click', () => void runSettingsSqlCleanup({ mode: 'olderThanDays', days: 7 }, '최근 7일 이상 수정되지 않은 SQL 파일을 모두 삭제할까요?'));
	qs('#btn-sql-clean-30d').addEventListener('click', () => void runSettingsSqlCleanup({ mode: 'olderThanDays', days: 30 }, '최근 30일 이상 수정되지 않은 SQL 파일을 모두 삭제할까요?'));
	qs('#btn-sql-clean-selected').addEventListener('click', () => {
		const ids = [...settingsSqlSelectedIds];
		if (!ids.length) return;
		void runSettingsSqlCleanup({ mode: 'ids', ids }, `선택한 ${ids.length}개 SQL 파일을 서버에서 삭제할까요?`);
	});
	qs('#btn-sql-clean-all').addEventListener('click', () => void runSettingsSqlCleanup({ mode: 'all' }, '서버에 저장된 모든 SQL 파일을 삭제할까요?'));
	qs('#btn-copy-token').addEventListener('click', () => {
		navigator.clipboard?.writeText(qs('#settings-sync-token').value);
		toast('연동 토큰을 복사했습니다.');
	});
	qs('#btn-rotate-token').addEventListener('click', async () => {
		const ok = await openConfirmModal({
			title: '연동 토큰 재발급',
			message: '연동 토큰을 재발급하면 기존 vs Hoon 설정의 토큰도 갱신해야 합니다. 계속할까요?',
			confirmLabel: '재발급',
			danger: true
		});
		if (!ok) return;
		const { syncToken } = await api('/api/auth/sync-token/rotate', { method: 'POST' });
		qs('#settings-sync-token').value = syncToken;
		toast('연동 토큰을 재발급했습니다.');
	});
	qs('#change-pw-form').addEventListener('submit', async e => {
		e.preventDefault();
		try {
			await api('/api/auth/change-password', {
				method: 'POST',
				body: { currentPassword: qs('#pw-current').value, newPassword: qs('#pw-next').value }
			});
			qs('#pw-current').value = '';
			qs('#pw-next').value = '';
			toast('마스터 암호를 변경하고 암호화 파일을 다시 저장했습니다.');
		} catch (err) {
			toast(err.message);
		}
	});
	const mouseReportingInput = qs('#settings-mouse-reporting');
	mouseReportingInput.checked = terminalPrefs.mouseReporting;
	mouseReportingInput.addEventListener('change', () => {
		terminalPrefs.mouseReporting = mouseReportingInput.checked;
		localStorage.setItem('htools.vssh.mouseReporting', mouseReportingInput.checked ? '1' : '0');
		for (const tab of state.vssh.tabs) {
			tab.mouseFilter = undefined;
			if (!terminalPrefs.mouseReporting) tab.term?.write(DISABLE_MOUSE_MODES);
		}
	});
	qs('#btn-bridge-download').addEventListener('click', downloadLocalBridgeAgent);
	qs('#btn-bridge-save').addEventListener('click', async () => {
		const url = qs('#settings-bridge-url').value.trim().replace(/\/+$/, '');
		const token = qs('#settings-bridge-token').value.trim();
		if (!url || !token) {
			toast('로컬 브리지 주소와 토큰을 입력하세요.');
			return;
		}
		state.localBridge.url = url;
		state.localBridge.token = token;
		state.localBridge.fromVshoon = false;
		try {
			const res = await bridgeApi('/api/wsl/distros');
			localStorage.setItem('htools.localBridge.url', url);
			localStorage.setItem('htools.localBridge.token', token);
			syncLocalBridgeSettingsUi();
			connectPendingRestoredWslTabs();
			syncLocalSftpPaneVisibility(state.vssh.sftpVisible);
			void syncLocalWslSessionsIntoTree();
			void restorePendingLocalDbConnections();
			toast(`로컬 WSL 브리지 연결 성공 (${(res.targets || []).length}개 대상 감지)`);
		} catch (err) {
			toast(`연결 실패: ${err.message}`);
		}
	});
	qs('#btn-vssh-import').addEventListener('click', async () => {
		try {
			const raw = qs('#vssh-import-json').value.trim();
			if (!raw) return;
			const res = await api('/api/vssh/import', { method: 'POST', body: { data: JSON.parse(raw) } });
			qs('#vssh-import-json').value = '';
			await loadVsshTree();
			toast(`${res.imported}개 항목을 가져왔습니다.`);
		} catch (err) {
			toast(err.message);
		}
	});
}

initTheme();
initPwa();
wireEvents();
bootAuth().catch(err => toast(err.message));
