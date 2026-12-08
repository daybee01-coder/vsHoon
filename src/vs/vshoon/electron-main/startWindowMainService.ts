/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { app, BrowserWindow, IpcMainInvokeEvent, screen } from 'electron';
import { Disposable, DisposableStore, toDisposable } from '../../base/common/lifecycle.js';
import { FileAccess } from '../../base/common/network.js';
import { isMacintosh, isWindows } from '../../base/common/platform.js';
import { URI } from '../../base/common/uri.js';
import { validatedIpcMain } from '../../base/parts/ipc/electron-main/ipcMain.js';
import { getNLSLanguage, getNLSMessages } from '../../nls.js';
import { IConfigurationService } from '../../platform/configuration/common/configuration.js';
import { IDialogMainService } from '../../platform/dialogs/electron-main/dialogMainService.js';
import { IEnvironmentMainService } from '../../platform/environment/electron-main/environmentMainService.js';
import { createDecorator } from '../../platform/instantiation/common/instantiation.js';
import { ILifecycleMainService } from '../../platform/lifecycle/electron-main/lifecycleMainService.js';
import { ILogService } from '../../platform/log/common/log.js';
import { IStateService } from '../../platform/state/node/state.js';
import { IThemeMainService } from '../../platform/theme/electron-main/themeMainService.js';
import { IWindowOpenable } from '../../platform/window/common/window.js';
import { ICodeWindow } from '../../platform/window/electron-main/window.js';
import { IWindowsMainService, OpenContext } from '../../platform/windows/electron-main/windows.js';
import { isRecentFolder } from '../../platform/workspaces/common/workspaces.js';
import { IWorkspacesHistoryMainService } from '../../platform/workspaces/electron-main/workspacesHistoryMainService.js';
import { IVShoonRecentProject, IVShoonRecentProjectInput, prunePinnedProjects, toggleVShoonPinnedProject, toVShoonRecentProjects } from '../common/recentProjects.js';
import { buildVShoonStartWindowThemeCss, getDefaultStartWindowBackground, getDefaultStartWindowForeground, IVShoonStartWindowTheme, resolveVShoonStartWindowTheme, sanitizeVShoonStartWindowTheme, toOpaqueHexColor } from '../common/startWindowTheme.js';

const START_WINDOW_CHANNEL = 'vscode:vshoonStartWindow';
const PINNED_PROJECTS_KEY = 'vshoon.startWindow.pinnedProjects';
const DISPLAY_KEY = 'vshoon.startWindow.display';
const THEME_KEY = 'vshoon.startWindow.theme';
const WORKBENCH_THEME_STORAGE_KEY = 'theme';
const LIVE_THEME_CAPTURE_TIMEOUT_MS = 400;

const CAPTURE_WORKBENCH_THEME_SCRIPT = `(() => {
	const root = document.documentElement;
	const workbench = document.querySelector('.monaco-workbench');
	const classSource = workbench || document.body;
	if (!classSource) {
		return undefined;
	}
	const classes = classSource.classList;
	let baseTheme;
	if (classes.contains('hc-light')) {
		baseTheme = 'hc-light';
	} else if (classes.contains('hc-black')) {
		baseTheme = 'hc-black';
	} else if (classes.contains('vs-dark')) {
		baseTheme = 'vs-dark';
	} else if (classes.contains('vs')) {
		baseTheme = 'vs';
	}
	if (!baseTheme) {
		return undefined;
	}
	const rootStyle = getComputedStyle(root);
	const bodyStyle = getComputedStyle(document.body);
	const readVar = name => {
		const v = (rootStyle.getPropertyValue(name) || bodyStyle.getPropertyValue(name) || '').trim();
		return v || undefined;
	};
	const background = readVar('--vscode-editor-background') || readVar('--vscode-sideBar-background');
	const foreground = readVar('--vscode-foreground');
	if (!background || !foreground) {
		return undefined;
	}
	return {
		baseTheme,
		background,
		foreground,
		colors: {
			titleBarBackground: readVar('--vscode-titleBar-activeBackground') || background,
			titleBarForeground: readVar('--vscode-titleBar-activeForeground') || foreground,
			titleBarBorder: readVar('--vscode-titleBar-border'),
			descriptionForeground: readVar('--vscode-descriptionForeground'),
			iconForeground: readVar('--vscode-icon-foreground'),
			focusBorder: readVar('--vscode-focusBorder'),
			listHoverBackground: readVar('--vscode-list-hoverBackground'),
			listActiveSelectionBackground: readVar('--vscode-list-activeSelectionBackground'),
			listActiveSelectionForeground: readVar('--vscode-list-activeSelectionForeground'),
			buttonBackground: readVar('--vscode-button-background'),
			buttonForeground: readVar('--vscode-button-foreground'),
			buttonBorder: readVar('--vscode-button-border'),
			buttonHoverBackground: readVar('--vscode-button-hoverBackground'),
			buttonSecondaryBackground: readVar('--vscode-button-secondaryBackground'),
			buttonSecondaryForeground: readVar('--vscode-button-secondaryForeground'),
			buttonSecondaryHoverBackground: readVar('--vscode-button-secondaryHoverBackground'),
			scrollbarSliderBackground: readVar('--vscode-scrollbarSlider-background'),
			scrollbarSliderHoverBackground: readVar('--vscode-scrollbarSlider-hoverBackground')
		}
	};
})()`;

interface IVShoonStartWindowOptions {
	readonly quitWhenClosed?: boolean;
	readonly sourceWindowId?: number;
}

/** The enumerated set of things the renderer may ask for. Anything else is refused. */
type VShoonStartWindowRequest =
	| { readonly type: 'projects' }
	| { readonly type: 'openRecent'; readonly id: string }
	| { readonly type: 'removeRecent'; readonly id: string }
	| { readonly type: 'togglePin'; readonly id: string }
	| { readonly type: 'chooseFolder' }
	| { readonly type: 'chooseWorkspace' }
	| { readonly type: 'openEmpty' }
	| { readonly type: 'quit' }
	| { readonly type: 'configuration' };

export interface IVShoonStartWindowResponse {
	readonly projects?: readonly IVShoonRecentProject[];
	readonly opened?: boolean;
	readonly nls?: IVShoonStartWindowNls;
	readonly theme?: IVShoonStartWindowTheme;
}

/** The translated messages the renderer needs before it can display any text. */
export interface IVShoonStartWindowNls {
	readonly messages: string[];
	readonly language: string | undefined;
}

export type { IVShoonStartWindowTheme };

export const IVShoonStartWindowMainService = createDecorator<IVShoonStartWindowMainService>('vshoonStartWindowMainService');

export interface IVShoonStartWindowMainService {

	readonly _serviceBrand: undefined;

	/**
	 * Whether the start window is currently the visible owner of the launch. This is `false`
	 * once the user has chosen an action, even while the window is still alive.
	 */
	readonly ownsLaunch: boolean;

	/**
	 * Creates the start window and resolves once it is loaded, not once the user has chosen.
	 *
	 * Startup must be allowed to finish while the launcher waits for input: application storage
	 * only initializes at `LifecycleMainPhase.AfterWindowOpen`, which `CodeApplication` sets after
	 * `openFirstWindow` returns, and the recent list cannot be read before that.
	 */
	show(options?: IVShoonStartWindowOptions): Promise<boolean>;

	/** Brings the start window back to the foreground for a second launch request. */
	focus(): void;

	/** Steps the start window down because another launch request is opening a workbench window. */
	supersede(): void;
}

export class VShoonStartWindowMainService extends Disposable implements IVShoonStartWindowMainService {

	declare readonly _serviceBrand: undefined;

	private readonly windowDisposables = this._register(new DisposableStore());

	private window: BrowserWindow | undefined;
	private state: 'closed' | 'showing' | 'released' = 'closed';
	private releaseHandle: Timeout | undefined;
	private quitWhenClosed = true;
	private currentTheme: IVShoonStartWindowTheme | undefined;
	private insertedThemeCssKey: string | undefined;
	private sourceProfileName: string | undefined;

	/** The model the renderer currently shows, and the only ids an action may name. */
	private projects: readonly IVShoonRecentProject[] = [];

	constructor(
		@ILogService private readonly logService: ILogService,
		@IEnvironmentMainService private readonly environmentMainService: IEnvironmentMainService,
		@IWorkspacesHistoryMainService private readonly workspacesHistoryMainService: IWorkspacesHistoryMainService,
		@IWindowsMainService private readonly windowsMainService: IWindowsMainService,
		@IDialogMainService private readonly dialogMainService: IDialogMainService,
		@IStateService private readonly stateService: IStateService,
		@IThemeMainService private readonly themeMainService: IThemeMainService,
		@IConfigurationService private readonly configurationService: IConfigurationService,
		@ILifecycleMainService private readonly lifecycleMainService: ILifecycleMainService
	) {
		super();
	}

	get ownsLaunch(): boolean {
		return this.state === 'showing';
	}

	async show(options?: IVShoonStartWindowOptions): Promise<boolean> {
		const source = this.resolveSourceWindow(options?.sourceWindowId);
		if (this.state !== 'closed') {
			if (this.state === 'showing') {
				const refreshed = await this.resolveTheme(source);
				await this.applyThemeToOpenWindow(refreshed);
				this.focus();

				return true;
			}

			return false;
		}

		this.state = 'showing';
		this.quitWhenClosed = options?.quitWhenClosed !== false;
		this.sourceProfileName = source?.profile && !source.profile.isDefault ? source.profile.name : undefined;
		const theme = this.currentTheme = await this.resolveTheme(source);
		const defaultBg = getDefaultStartWindowBackground(theme.baseTheme);
		const defaultFg = getDefaultStartWindowForeground(theme.baseTheme);
		const windowBg = toOpaqueHexColor(theme.background, defaultBg);
		const titleBarBg = toOpaqueHexColor(theme.colors?.titleBarBackground ?? theme.background, windowBg);
		const titleBarFg = toOpaqueHexColor(theme.colors?.titleBarForeground ?? theme.foreground, defaultFg);

		const previousDisplayId = this.stateService.getItem<number>(DISPLAY_KEY);
		const display = source?.win && !source.win.isDestroyed()
			? screen.getDisplayMatching(source.getBounds())
			: screen.getAllDisplays().find(candidate => candidate.id === previousDisplayId) ?? screen.getPrimaryDisplay();
		const { x, y, width: availableWidth, height: availableHeight } = display.workArea;
		const width = Math.min(720, availableWidth);
		const height = Math.min(520, availableHeight);

		const window = this.window = new BrowserWindow({
			title: 'vs Hoon',
			x: x + Math.round((availableWidth - width) / 2),
			y: y + Math.round((availableHeight - height) / 2),
			width,
			height,
			minWidth: Math.min(560, width),
			minHeight: Math.min(400, height),
			show: false,
			autoHideMenuBar: true,
			backgroundColor: windowBg,
			...(isWindows ? {
				titleBarStyle: 'hidden',
				titleBarOverlay: {
					color: titleBarBg,
					symbolColor: titleBarFg,
					height: 35
				}
			} satisfies Pick<Electron.BrowserWindowConstructorOptions, 'titleBarStyle' | 'titleBarOverlay'> : {}),
			webPreferences: {
				preload: FileAccess.asFileUri('vs/base/parts/sandbox/electron-browser/preload-aux.js').fsPath,
				contextIsolation: true,
				nodeIntegration: false,
				sandbox: true,
				spellcheck: false
			}
		});

		this.windowDisposables.add(toDisposable(() => {
			this.window = undefined;
			this.insertedThemeCssKey = undefined;
			if (!window.isDestroyed()) {
				window.destroy();
			}
		}));

		window.setMenuBarVisibility(false);
		window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
		window.webContents.once('dom-ready', () => {
			if (!window.isDestroyed() && this.currentTheme) {
				void window.webContents.insertCSS(buildVShoonStartWindowThemeCss(this.currentTheme)).then(key => {
					this.insertedThemeCssKey = key;
				}).catch(() => undefined);
			}
		});

		const onRequest = async (event: IpcMainInvokeEvent, request: unknown): Promise<IVShoonStartWindowResponse> => {
			if (event.sender.id !== window.webContents.id) {
				throw new Error('Unexpected sender for the VShoon start window channel.');
			}

			return this.handleRequest(request);
		};

		validatedIpcMain.handle(START_WINDOW_CHANNEL, onRequest);
		this.windowDisposables.add(toDisposable(() => validatedIpcMain.removeHandler(START_WINDOW_CHANNEL)));

		const rememberDisplay = () => {
			const displayId = this.getDisplayId();
			if (displayId !== undefined && this.stateService.getItem<number>(DISPLAY_KEY) !== displayId) {
				this.stateService.setItem(DISPLAY_KEY, displayId);
			}
		};
		window.on('move', rememberDisplay);
		window.once('ready-to-show', () => {
			window.show();
			rememberDisplay();
		});
		window.once('closed', () => this.onClosed());

		try {
			await window.loadURL(FileAccess.asBrowserUri('vs/vshoon/electron-sandbox/startWindow/startWindow.html').toString(true));
		} catch (error) {

			// Closing the window while it is still loading rejects `loadURL`. The launcher is
			// already gone at that point, so the launch must not fail because of it.
			if (!this.window) {
				return true;
			}

			this.logService.error('vshoon#startWindow: failed to load', error);
			this.windowDisposables.clear();
			this.state = 'closed';

			throw error;
		}

		return true;
	}

	/**
	 * The launcher is the only window at this point, so closing it without choosing anything ends
	 * the session. Once it has handed off, the workbench window owns the lifecycle instead.
	 */
	private onClosed(): void {
		const wasOwningLaunch = this.state === 'showing';
		this.state = 'closed';
		this.windowDisposables.clear();

		if (wasOwningLaunch && this.quitWhenClosed) {
			this.lifecycleMainService.quit();
		}
	}

	private async handleRequest(request: unknown): Promise<IVShoonStartWindowResponse> {
		const parsed = parseRequest(request);
		if (!parsed) {
			this.logService.warn('vshoon#startWindow: refused an unsupported request');

			throw new Error('Unsupported VShoon start window request.');
		}

		switch (parsed.type) {
			case 'configuration':
				return {
					nls: { messages: getNLSMessages(), language: getNLSLanguage() },
					theme: this.currentTheme ?? this.getFallbackTheme()
				};

			case 'projects':
				return { projects: await this.loadProjects() };

			case 'togglePin':
				return { projects: await this.togglePin(parsed.id) };

			case 'removeRecent':
				return { projects: await this.removeRecent(parsed.id) };

			case 'openRecent':
				return this.openRecent(parsed.id);

			case 'chooseFolder':
				return this.openPicked(await this.dialogMainService.pickFolder({}, this.window), 'folder');

			case 'chooseWorkspace':
				return this.openPicked(await this.dialogMainService.pickWorkspace({}, this.window), 'workspace');

			case 'openEmpty':
				return this.openWindow(() => this.windowsMainService.openEmptyWindow({
					context: OpenContext.DESKTOP,
					vshoonDisplayId: this.getDisplayId()
				}, this.sourceProfileName ? { forceProfile: this.sourceProfileName } : undefined));

			case 'quit':
				this.window?.close(); // `onClosed` ends the session

				return {};
		}
	}

	private resolveSourceWindow(sourceWindowId?: number): ICodeWindow | undefined {
		if (sourceWindowId !== undefined) {
			const explicit = this.windowsMainService.getWindowById(sourceWindowId);
			if (explicit?.win && !explicit.win.isDestroyed()) {
				return explicit;
			}
		}
		const lastActive = this.windowsMainService.getLastActiveWindow();
		if (lastActive?.win && !lastActive.win.isDestroyed()) {
			return lastActive;
		}
		return this.windowsMainService.getWindows().find(candidate => candidate.win && !candidate.win.isDestroyed());
	}

	private async resolveTheme(source?: ICodeWindow): Promise<IVShoonStartWindowTheme> {
		const liveTheme = await this.captureLiveWorkbenchTheme(source);
		if (liveTheme) {
			this.stateService.setItem(THEME_KEY, liveTheme);
		}
		return this.getFallbackTheme(liveTheme);
	}

	private getFallbackTheme(liveTheme?: IVShoonStartWindowTheme): IVShoonStartWindowTheme {
		return resolveVShoonStartWindowTheme({
			liveTheme,
			storedTheme: this.stateService.getItem<unknown>(THEME_KEY),
			splash: this.themeMainService.getWindowSplash(undefined),
			storedBaseTheme: this.stateService.getItem<unknown>(WORKBENCH_THEME_STORAGE_KEY),
			configuredColorTheme: this.configurationService.getValue<unknown>('workbench.colorTheme'),
			backgroundColor: this.themeMainService.getBackgroundColor(),
			colorScheme: this.themeMainService.getColorScheme(),
			autoDetectColorScheme: this.themeMainService.isAutoDetectColorScheme(),
			autoDetectHighContrast: this.configurationService.getValue<boolean>('window.autoDetectHighContrast') !== false,
			customTitleBar: isWindows
		});
	}

	private async captureLiveWorkbenchTheme(source?: ICodeWindow): Promise<IVShoonStartWindowTheme | undefined> {
		const target = source ?? this.resolveSourceWindow();
		const contents = target?.win && !target.win.isDestroyed() ? target.win.webContents : undefined;
		if (!contents || contents.isDestroyed()) {
			return undefined;
		}

		let timer: Timeout | undefined;
		try {
			const raw = await Promise.race([
				contents.executeJavaScript(CAPTURE_WORKBENCH_THEME_SCRIPT, true),
				new Promise<undefined>(resolve => {
					timer = setTimeout(() => resolve(undefined), LIVE_THEME_CAPTURE_TIMEOUT_MS);
				})
			]);
			return sanitizeVShoonStartWindowTheme(raw, isWindows);
		} catch (error) {
			this.logService.trace('vshoon#startWindow: unable to capture live Workbench theme', error);
			return undefined;
		} finally {
			if (timer) {
				clearTimeout(timer);
			}
		}
	}

	private async applyThemeToOpenWindow(theme: IVShoonStartWindowTheme): Promise<void> {
		this.currentTheme = theme;
		const window = this.window;
		if (!window || window.isDestroyed()) {
			return;
		}

		const defaultBg = getDefaultStartWindowBackground(theme.baseTheme);
		const defaultFg = getDefaultStartWindowForeground(theme.baseTheme);
		const windowBg = toOpaqueHexColor(theme.background, defaultBg);
		const titleBarBg = toOpaqueHexColor(theme.colors?.titleBarBackground ?? theme.background, windowBg);
		const titleBarFg = toOpaqueHexColor(theme.colors?.titleBarForeground ?? theme.foreground, defaultFg);

		window.setBackgroundColor(windowBg);
		if (isWindows) {
			try {
				window.setTitleBarOverlay({ color: titleBarBg, symbolColor: titleBarFg, height: 35 });
			} catch {
				// Ignore if titleBarOverlay is unavailable on this window state.
			}
		}

		const previousKey = this.insertedThemeCssKey;
		try {
			this.insertedThemeCssKey = await window.webContents.insertCSS(buildVShoonStartWindowThemeCss(theme));
			if (previousKey) {
				await window.webContents.removeInsertedCSS(previousKey).catch(() => undefined);
			}
			await window.webContents.executeJavaScript(`document.documentElement.dataset.vscodeTheme = ${JSON.stringify(theme.baseTheme)};`).catch(() => undefined);
		} catch {
			// Renderer may still be loading or closing.
		}
	}

	/** Reads the recent list and overlays the VShoon-owned pin state. */
	private async loadProjects(): Promise<readonly IVShoonRecentProject[]> {
		const recent = await this.workspacesHistoryMainService.getRecentlyOpened();
		const inputs: IVShoonRecentProjectInput[] = recent.workspaces.map(entry => isRecentFolder(entry)
			? { kind: 'folder', uri: entry.folderUri, label: entry.label, remoteAuthority: entry.remoteAuthority }
			: { kind: 'workspace', uri: entry.workspace.configPath, label: entry.label, remoteAuthority: entry.remoteAuthority });

		this.projects = toVShoonRecentProjects(inputs, this.readPinned());
		this.logService.trace(`vshoon#startWindow: ${this.projects.length} recent entries`);

		return this.projects;
	}

	private async togglePin(id: string): Promise<readonly IVShoonRecentProject[]> {
		if (!this.resolve(id)) {
			return this.projects;
		}

		this.writePinned(toggleVShoonPinnedProject(this.readPinned(), id));

		return this.loadProjects();
	}

	private async removeRecent(id: string): Promise<readonly IVShoonRecentProject[]> {
		const project = this.resolve(id);
		if (!project) {
			return this.projects;
		}

		await this.workspacesHistoryMainService.removeRecentlyOpened([URI.parse(project.id)]);
		const projects = await this.loadProjects();

		// A removed entry can no longer be shown, so its pin has nothing left to order.
		this.writePinned(prunePinnedProjects(this.readPinned(), projects));

		return projects;
	}

	private async openRecent(id: string): Promise<IVShoonStartWindowResponse> {
		const project = this.resolve(id);
		if (!project) {
			this.logService.warn('vshoon#startWindow: ignored an unknown recent entry');

			return { projects: this.projects };
		}

		return this.openTarget(URI.parse(project.id), project.kind);
	}

	private async openPicked(paths: string[] | undefined, kind: 'folder' | 'workspace'): Promise<IVShoonStartWindowResponse> {
		const path = paths?.at(0);
		if (!path) {
			return { projects: this.projects }; // the dialog was cancelled
		}

		return this.openTarget(URI.file(path), kind);
	}

	private openTarget(uri: URI, kind: 'folder' | 'workspace'): Promise<IVShoonStartWindowResponse> {
		const openable: IWindowOpenable = kind === 'folder' ? { folderUri: uri } : { workspaceUri: uri };

		return this.openWindow(() => this.windowsMainService.open({
			context: OpenContext.DESKTOP,
			cli: this.environmentMainService.args,
			forceNewWindow: true,
			vshoonNewProjectWindow: true,
			vshoonDisplayId: this.getDisplayId(),
			urisToOpen: [openable]
		}));
	}

	private getDisplayId(): number | undefined {
		return this.window && !this.window.isDestroyed()
			? screen.getDisplayMatching(this.window.getBounds()).id
			: undefined;
	}

	/**
	 * Hands the launch over to a workbench window.
	 *
	 * The start window is hidden rather than closed, because it can still be the only window and
	 * closing it here would trigger Electron's window-all-closed lifecycle before the new window
	 * exists. `releaseWhenWorkbenchOpens` disposes it once that window is there.
	 */
	private async openWindow(open: () => Promise<ICodeWindow[]>): Promise<IVShoonStartWindowResponse> {
		if (this.state !== 'showing') {
			return { opened: false };
		}
		this.state = 'released';
		this.window?.hide();

		try {
			const windows = await open();
			if (windows.length === 0) {
				this.state = 'showing';
				this.focus();
				return { opened: false };
			}
			this.releaseWhenWorkbenchOpens(windows);
		} catch (error) {
			this.state = 'showing';
			this.focus();
			this.logService.error('vshoon#startWindow: failed to open a window', error);

			throw error;
		}

		return { opened: true };
	}

	private resolve(id: string): IVShoonRecentProject | undefined {
		return this.projects.find(project => project.id === id);
	}

	private readPinned(): string[] {
		const stored = this.stateService.getItem<unknown>(PINNED_PROJECTS_KEY);

		return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
	}

	private writePinned(pinnedIds: readonly string[]): void {
		this.stateService.setItem(PINNED_PROJECTS_KEY, [...pinnedIds]);
	}

	focus(): void {
		const window = this.window;
		if (!window || window.isDestroyed()) {
			return;
		}

		// macOS: a programmatic focus does not raise the application itself, so ask for
		// the foreground explicitly the same way the upstream launch service does.
		if (isMacintosh) {
			app.focus({ steal: true });
		}

		if (window.isMinimized()) {
			window.restore();
		}

		window.show();
		window.focus();
	}

	supersede(): void {
		if (this.state === 'closed') {
			return;
		}

		this.logService.trace('vshoon#startWindow: superseded by another launch request');
		this.state = 'released';

		// Hide rather than close: the start window can still be the only window and closing
		// it here would trigger Electron's window-all-closed lifecycle before the workbench
		// window of the superseding request exists.
		this.window?.hide();
		this.releaseWhenWorkbenchOpens();
	}

	private releaseWhenWorkbenchOpens(expectedWindows?: readonly ICodeWindow[]): void {
		if (this.releaseHandle) {
			return;
		}

		const handle = this.releaseHandle = setInterval(() => {
			const windows = expectedWindows ?? this.windowsMainService.getWindows();
			if (windows.some(window => window.isReady && window.win && !window.win.isDestroyed())) {
				clearInterval(handle);
				this.releaseHandle = undefined;
				this.state = 'closed';
				this.windowDisposables.clear();
			} else if (expectedWindows?.every(window => !window.win || window.win.isDestroyed())) {
				clearInterval(handle);
				this.releaseHandle = undefined;
				this.state = 'showing';
				this.focus();
			}
		}, 50);

		this.windowDisposables.add(toDisposable(() => {
			clearInterval(handle);
			this.releaseHandle = undefined;
		}));
	}
}

/** Narrows an untrusted renderer payload to the enumerated request set. */
function parseRequest(request: unknown): VShoonStartWindowRequest | undefined {
	if (!request || typeof request !== 'object') {
		return undefined;
	}

	const { type, id } = request as { type?: unknown; id?: unknown };
	switch (type) {
		case 'configuration':
		case 'projects':
		case 'chooseFolder':
		case 'chooseWorkspace':
		case 'openEmpty':
		case 'quit':
			return { type };

		case 'openRecent':
		case 'removeRecent':
		case 'togglePin':
			return typeof id === 'string' ? { type, id } : undefined;

		default:
			return undefined;
	}
}
