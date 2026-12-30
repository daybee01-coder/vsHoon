import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
	addTabToPane,
	buildClipboardImageFileName,
	computeDropZone,
	createMouseReportingFilter,
	disableAllBroadcastTabs,
	disableBroadcastTab,
	enableAllBroadcastTabs,
	enableBroadcastTab,
	extensionForImageMime,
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
} from '../public/vsshWorkspace.js';

test('tab drag-and-drop reordering within the same pane and moving across panes', () => {
	let { root, paneId: p1 } = addTabToPane(null, 'p1', 't1');
	({ root } = addTabToPane(root, p1, 't2'));
	({ root } = addTabToPane(root, p1, 't3'));

	// Reorder t1 after t3 (index 3 -> settles at index 2)
	let res = reorderOrMoveTab(root, 't1', p1, 3);
	assert.equal(res.changed, true);
	assert.deepEqual(findPaneById(res.root, p1).tabIds, ['t2', 't3', 't1']);
	assert.equal(findPaneById(res.root, p1).activeTabId, 't1');

	// Reorder t1 back to index 0
	res = reorderOrMoveTab(res.root, 't1', p1, 0);
	assert.equal(res.changed, true);
	assert.deepEqual(findPaneById(res.root, p1).tabIds, ['t1', 't2', 't3']);

	// No-op when dropping at same position
	const noop = reorderOrMoveTab(res.root, 't2', p1, 1);
	assert.equal(noop.changed, false);
});

test('tab drag-and-drop screen splitting (horizontal & vertical) and automatic empty pane collapse', () => {
	let { root, paneId: p1 } = addTabToPane(null, 'p1', 't1');

	// Splitting a single-tab pane with itself is a safe no-op
	const selfSplit = splitPaneWithTab(root, 't1', p1, 'right');
	assert.equal(selfSplit.changed, false);
	assert.equal(getAllPanes(selfSplit.root).length, 1);

	// Add t2 and t3, split t2 to the right
	({ root } = addTabToPane(root, p1, 't2'));
	({ root } = addTabToPane(root, p1, 't3'));
	const splitRight = splitPaneWithTab(root, 't2', p1, 'right');
	assert.equal(splitRight.changed, true);
	assert.equal(splitRight.root.type, 'split');
	assert.equal(splitRight.root.direction, 'horizontal');
	assert.equal(getAllPanes(splitRight.root).length, 2);
	const p2 = splitRight.paneId;
	assert.deepEqual(findPaneById(splitRight.root, p1).tabIds, ['t1', 't3']);
	assert.deepEqual(findPaneById(splitRight.root, p2).tabIds, ['t2']);
	assert.equal(getTopRightPane(splitRight.root).id, p2);

	// Split t3 downward from p2 -> 3 panes, top-right is still p2
	const splitDown = splitPaneWithTab(splitRight.root, 't3', p2, 'bottom');
	assert.equal(splitDown.changed, true);
	assert.equal(getAllPanes(splitDown.root).length, 3);
	const p3 = splitDown.paneId;
	assert.equal(getTopRightPane(splitDown.root).id, p2);

	// Move t3 (only tab in p3) into p1 -> p3 collapses automatically
	const moved = reorderOrMoveTab(splitDown.root, 't3', p1, 1);
	assert.equal(moved.changed, true);
	assert.equal(getAllPanes(moved.root).length, 2);
	assert.deepEqual(findPaneById(moved.root, p1).tabIds, ['t1', 't3']);

	// Closing the last tab in p2 collapses back to a single root pane (p1)
	const removed = removeTabFromLayout(moved.root, 't2');
	assert.equal(removed.root.type, 'pane');
	assert.equal(removed.root.id, p1);
	assert.equal(removed.nextActivePaneId, p1);
	assert.equal(findPaneContainingTab(removed.root, 't1').id, p1);
});

test('computeDropZone identifies left, right, top, bottom, and center zones accurately', () => {
	assert.equal(computeDropZone(0.1, 0.5), 'left');
	assert.equal(computeDropZone(0.9, 0.5), 'right');
	assert.equal(computeDropZone(0.5, 0.1), 'top');
	assert.equal(computeDropZone(0.5, 0.9), 'bottom');
	assert.equal(computeDropZone(0.5, 0.5), 'center');
});

test('Shift+click broadcast activation, context-menu activation, and multi-tab command routing', () => {
	const allTabs = ['t1', 't2', 't3'];
	let activeSet = new Set();

	// Shift+click t2 while t1 is focused -> activates BOTH t1 and t2 so typing in either sends to both
	activeSet = toggleBroadcastShiftClick(activeSet, 't2', 't1');
	assert.deepEqual([...activeSet].sort(), ['t1', 't2']);

	// Typing in t1 OR t2 routes to both t1 and t2; typing in non-active t3 routes ONLY to t3
	assert.deepEqual(getBroadcastTargetTabIds(activeSet, 't1', allTabs), ['t1', 't2']);
	assert.deepEqual(getBroadcastTargetTabIds(activeSet, 't2', allTabs), ['t1', 't2']);
	assert.deepEqual(getBroadcastTargetTabIds(activeSet, 't3', allTabs), ['t3']);

	// Shift+click t2 again -> deactivates t2, keeps t1
	activeSet = toggleBroadcastShiftClick(activeSet, 't2', 't1');
	assert.deepEqual([...activeSet], ['t1']);

	// Context menu: enable single tab, enable all, disable single tab, disable all
	activeSet = enableBroadcastTab(activeSet, 't3');
	assert.deepEqual([...activeSet].sort(), ['t1', 't3']);

	activeSet = enableAllBroadcastTabs(allTabs);
	assert.deepEqual([...activeSet].sort(), ['t1', 't2', 't3']);
	assert.deepEqual(getBroadcastTargetTabIds(activeSet, 't3', allTabs), ['t1', 't2', 't3']);

	activeSet = disableBroadcastTab(activeSet, 't2');
	assert.deepEqual([...activeSet].sort(), ['t1', 't3']);

	activeSet = disableAllBroadcastTabs();
	assert.equal(activeSet.size, 0);
	assert.deepEqual(getBroadcastTargetTabIds(activeSet, 't1', allTabs), ['t1']);
});

test('clipboard image paste helpers format filenames, guard Excel text+image copies, and honor bracketed paste', () => {
	assert.equal(extensionForImageMime('image/png'), 'png');
	assert.equal(extensionForImageMime('image/jpeg; charset=binary'), 'jpg');
	assert.equal(extensionForImageMime('image/webp'), 'webp');
	assert.equal(extensionForImageMime('unknown/type'), 'png');

	const sampleDate = new Date(2026, 11, 23, 9, 15, 30);
	assert.equal(
		buildClipboardImageFileName('image/png', sampleDate, 'ab12'),
		'htools-clip-20261223-091530-ab12.png'
	);
	assert.equal(
		sanitizeDroppedFileName('my screenshot (1).png', 'image/png', sampleDate),
		'htools-20261223-091530-my_screenshot__1_.png'
	);

	// Image-only clipboard -> image paste
	assert.equal(shouldTreatAsImagePaste(true, ''), true);
	// Finder/Explorer copied image file whose plainText equals filename -> image paste
	assert.equal(shouldTreatAsImagePaste(true, 'photo.png', 'photo.png'), true);
	// Spreadsheet copy with both plain text cells and PNG snapshot -> text paste
	assert.equal(shouldTreatAsImagePaste(true, 'col1\tcol2\n1\t2', 'image.png'), false);
	assert.equal(shouldTreatAsImagePaste(false, ''), false);

	// Bracketed paste mode wraps payload in CSI 200~ ... 201~ for AI CLIs (Claude Code / Codex / Gemini)
	assert.equal(
		formatTerminalPastePayload('/tmp/htools-clip-20261223-091530-ab12.png', true),
		'\x1b[200~/tmp/htools-clip-20261223-091530-ab12.png\x1b[201~'
	);
	assert.equal(
		formatTerminalPastePayload('/tmp/htools-clip-20261223-091530-ab12.png', false),
		'/tmp/htools-clip-20261223-091530-ab12.png'
	);
	assert.equal(formatTerminalPastePayload('line1\nline2', false), 'line1\rline2');
});

test('mouse reporting filter keeps other modes and handles split sequences', () => {
	const run = (...chunks) => {
		const filter = createMouseReportingFilter();
		return chunks.map(filter).join('');
	};
	assert.deepEqual([
		run('a\x1b[?1000h\x1b[?1002;1006hb\x1b[?1003l'),
		run('\x1b[?1049;1002;2004h'),
		run('a\x1b', '[?10', '02hb'),
		run('\x1b', '[31m한\x1b[?25', 'l')
	], ['ab', '\x1b[?1049;2004h', 'ab', '\x1b[31m한\x1b[?25l']);
});
