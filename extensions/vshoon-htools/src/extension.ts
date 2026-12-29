/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { LocalWslBridgeServer } from './localWslBridge';
import { buildHtoolsEmbedUrl, DEFAULT_HTOOLS_URL, extractHtoolsOrigin, findHtoolsServer, normalizeHtoolsServerUrl, shouldOpenHtoolsInIntegratedBrowser } from './url';

const APP_VIEW_TYPE = 'vshoon.htools.app';
const LAUNCHER_VIEW_ID = 'vshoon.htools.launcher';
const INTEGRATED_BROWSER_COMMAND = '_vshoon.htools.openIntegratedBrowser';

function getServerConfiguration(): { url: string; useDefault: boolean } {
	const config = vscode.workspace.getConfiguration('vshoon.htools');
	const inspected = config.inspect<string>('serverUrl');
	const url = normalizeHtoolsServerUrl(config.get<string>('serverUrl'));
	const useDefault = !inspected || [inspected.globalValue, inspected.workspaceValue, inspected.workspaceFolderValue].every(value => value === undefined);
	return { url: url ?? DEFAULT_HTOOLS_URL, useDefault };
}

function getEmbedTheme(): 'dark' | 'light' | undefined {
	const sync = vscode.workspace.getConfiguration('vshoon.htools').get<boolean>('embedThemeSync', true);
	if (!sync) {
		return undefined;
	}
	const kind = vscode.window.activeColorTheme.kind;
	return kind === vscode.ColorThemeKind.Light || kind === vscode.ColorThemeKind.HighContrastLight ? 'light' : 'dark';
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

async function checkServerReachable(baseUrl: string, verifyHtools: boolean): Promise<boolean> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 2500);
	try {
		const res = await fetch(`${baseUrl}/api/health`, { signal: controller.signal, redirect: verifyHtools ? 'error' : 'follow' });
		if (!res.ok || !verifyHtools) {
			return res.ok;
		}
		const body = await res.json() as { name?: string };
		return body.name === 'Htools';
	} catch {
		return false;
	} finally {
		clearTimeout(timer);
	}
}

class HtoolsAppController implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined;
	private readonly disposables: vscode.Disposable[] = [];
	private readonly localBridge = new LocalWslBridgeServer();
	private bridgeStartup: ReturnType<LocalWslBridgeServer['ensureStarted']> | undefined;
	private opening = false;
	private loadId = 0;
	private connectedUrl: string | undefined;
	private integratedUrl: string | undefined;

	constructor() {
		this.disposables.push(
			vscode.workspace.onDidChangeConfiguration(event => {
				if (event.affectsConfiguration('vshoon.htools')) {
					void this.refreshPanel();
				}
			})
		);
	}

	dispose(): void {
		this.localBridge.dispose();
		this.panel?.dispose();
		this.panel = undefined;
		for (const d of this.disposables) {
			d.dispose();
		}
		this.disposables.length = 0;
	}

	/**
	 * Opens Htools as the single full-screen main page and hides sidebar, auxiliary bar,
	 * bottom panel, and top editor tabs.
	 */
	async openFullscreen(reload = false): Promise<void> {
		if (this.opening) {
			return;
		}
		this.opening = true;
		try {
			if (this.panel) {
				this.panel.reveal(vscode.ViewColumn.One, false);
			} else if (!await this.returnToIntegratedBrowser(reload)) {
				this.panel = vscode.window.createWebviewPanel(
					APP_VIEW_TYPE,
					vscode.l10n.t("Htools"),
					{ viewColumn: vscode.ViewColumn.One, preserveFocus: false },
					{
						enableScripts: true,
						retainContextWhenHidden: true
					}
				);
				const panel = this.panel;
				const msgSub = panel.webview.onDidReceiveMessage(async (msg: { type?: string }) => {
					if (!msg || typeof msg !== 'object') {
						return;
					}
					if (msg.type === 'reload') {
						await this.refreshPanel();
					} else if (msg.type === 'configure') {
						await this.configureServerUrl();
					} else if (msg.type === 'openExternal') {
						await this.openInBrowser();
					} else if (msg.type === 'requestBridge') {
						const loadId = this.loadId;
						this.bridgeStartup ??= this.localBridge.ensureStarted();
						const info = await this.bridgeStartup.catch(() => {
							this.bridgeStartup = undefined;
							return undefined;
						});
						if (info && this.panel === panel && this.loadId === loadId) {
							await panel.webview.postMessage({ type: 'bridgeReady', info });
						}
					}
				});
				panel.onDidDispose(() => {
					msgSub.dispose();
					if (this.panel === panel) {
						this.panel = undefined;
					}
				});
				await this.renderPanel(panel, reload);
			}

			// Hide sidebar, auxiliary bar, bottom panel, and switch editor tab filter to Htools (hides top tab bar).
			await Promise.allSettled([
				vscode.commands.executeCommand('workbench.action.closeSidebar'),
				vscode.commands.executeCommand('workbench.action.closeAuxiliaryBar'),
				vscode.commands.executeCommand('workbench.action.closePanel'),
				vscode.commands.executeCommand('vshoon.editorTabs.show.htools')
			]);
		} finally {
			this.opening = false;
		}
	}

	/** Returns to the browser editor directly, without flashing the connection page over it. */
	private async returnToIntegratedBrowser(reload: boolean): Promise<boolean> {
		if (!this.integratedUrl || this.integratedUrl !== getServerConfiguration().url) {
			return false;
		}
		return this.showIntegratedBrowser(this.integratedUrl, reload);
	}

	private async showIntegratedBrowser(serverUrl: string, navigate: boolean): Promise<boolean> {
		try {
			return await vscode.commands.executeCommand<boolean>(INTEGRATED_BROWSER_COMMAND, buildHtoolsEmbedUrl(serverUrl, getEmbedTheme()), navigate) === true;
		} catch (error) {
			console.warn('[Htools] Integrated Browser is unavailable.', error);
			return false;
		}
	}

	async refreshPanel(): Promise<void> {
		if (!this.panel) {
			return;
		}
		await this.renderPanel(this.panel, true);
	}

	async reload(): Promise<void> {
		if (this.panel) {
			await this.refreshPanel();
		} else if (this.integratedUrl) {
			await this.openFullscreen(true);
		}
	}

	async openInBrowser(): Promise<void> {
		const { url, useDefault } = getServerConfiguration();
		const destination = this.connectedUrl ?? await findHtoolsServer(url, useDefault, checkServerReachable) ?? url;
		await vscode.env.openExternal(vscode.Uri.parse(destination));
	}

	async configureServerUrl(): Promise<void> {
		const current = this.connectedUrl ?? getServerConfiguration().url;
		const input = await vscode.window.showInputBox({
			title: vscode.l10n.t("Configure Server URL"),
			prompt: vscode.l10n.t("Enter Htools server URL"),
			value: current,
			validateInput: value => normalizeHtoolsServerUrl(value) ? undefined : vscode.l10n.t("Enter a valid http:// or https:// URL.")
		});
		const normalized = normalizeHtoolsServerUrl(input);
		if (!normalized) {
			return;
		}
		const configured = getServerConfiguration();
		if (!configured.useDefault && normalized === configured.url) {
			await this.refreshPanel();
			return;
		}
		await vscode.workspace.getConfiguration('vshoon.htools').update('serverUrl', normalized, vscode.ConfigurationTarget.Global);
	}

	private async renderPanel(panel: vscode.WebviewPanel, reload: boolean): Promise<void> {
		const loadId = ++this.loadId;
		this.connectedUrl = undefined;
		const { url, useDefault } = getServerConfiguration();
		this.renderConnectionStatus(panel, url, true);
		const serverUrl = await findHtoolsServer(url, useDefault, checkServerReachable);
		const browserSignIn = serverUrl !== undefined && await shouldOpenHtoolsInIntegratedBrowser(serverUrl);
		if (this.panel !== panel || this.loadId !== loadId) {
			return;
		}
		if (!serverUrl) {
			this.renderConnectionStatus(panel, url, false);
			return;
		}
		this.connectedUrl = serverUrl;
		const embedUrl = buildHtoolsEmbedUrl(serverUrl, getEmbedTheme());
		if (browserSignIn) {
			const navigate = reload || (this.integratedUrl !== undefined && this.integratedUrl !== serverUrl);
			const opened = await this.showIntegratedBrowser(serverUrl, navigate);
			if (this.panel !== panel || this.loadId !== loadId) {
				return;
			}
			if (opened) {
				this.integratedUrl = serverUrl;
				panel.dispose();
				return;
			}
		}
		const origin = extractHtoolsOrigin(serverUrl);
		const nonce = randomBytes(16).toString('hex');
		const termCfg = vscode.workspace.getConfiguration('terminal.integrated');
		const editorCfg = vscode.workspace.getConfiguration('editor');
		const vsshTermCfg = vscode.workspace.getConfiguration('vssh.terminal');
		const terminalPrefs = {
			fontFamily: (vsshTermCfg.get<string>('fontFamily') || termCfg.get<string>('fontFamily') || editorCfg.get<string>('fontFamily') || '').trim(),
			fontSize: Number(vsshTermCfg.get<number>('fontSize') || termCfg.get<number>('fontSize') || 14),
			lineHeight: Number(termCfg.get<number>('lineHeight') || 1),
			minimumContrastRatio: Number(termCfg.get<number>('minimumContrastRatio') ?? 4.5)
		};

		const loadingLabel = escapeHtml(browserSignIn
			? vscode.l10n.t("Sign in to Htools in your browser.")
			: vscode.l10n.t("Opening Htools…"));
		const timeoutLabel = escapeHtml(new URL(serverUrl).protocol === 'https:'
			? vscode.l10n.t("Htools did not finish loading. If sign-in is required, open it in your browser.")
			: vscode.l10n.t("Htools did not finish loading. Try reconnecting or opening it in your browser."));
		const reloadLabel = escapeHtml(vscode.l10n.t("Reload"));
		const browserLabel = escapeHtml(vscode.l10n.t("Open in Browser"));
		panel.webview.html = `<!DOCTYPE html>
<html lang="ko">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; frame-src ${escapeHtml(origin)};">
	<style>
		html, body, iframe {
			margin: 0;
			padding: 0;
			width: 100%;
			height: 100%;
			border: 0;
			overflow: hidden;
			display: block;
			background: var(--vscode-editor-background);
		}
		#status {
			position: absolute;
			inset: 0;
			display: grid;
			place-content: center;
			gap: 12px;
			padding: 24px;
			background: var(--vscode-editor-background);
			color: var(--vscode-editor-foreground);
			font: 14px var(--vscode-font-family);
			text-align: center;
		}
		#status.timed-out {
			inset: auto 0 0;
			border-top: 1px solid var(--vscode-panel-border);
		}
		[hidden] { display: none !important; }
		button {
			padding: 6px 12px;
			border: 1px solid var(--vscode-button-border, transparent);
			border-radius: 4px;
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			font: inherit;
			cursor: pointer;
		}
	button.primary {
		background: var(--vscode-button-background);
		color: var(--vscode-button-foreground);
	}
	</style>
</head>
<body>
	<iframe id="htools-frame" data-src="${escapeHtml(embedUrl)}" allow="clipboard-read; clipboard-write" title="Htools"></iframe>
	<div id="status">
		<span role="status" id="loading">${loadingLabel}</span>
		<span role="status" id="timeout" hidden>${timeoutLabel}</span>
		<div id="actions"${browserSignIn ? '' : ' hidden'}>
			<button type="button" id="reload"${browserSignIn ? ' hidden' : ''}>${reloadLabel}</button>
			<button type="button" id="open-external" class="primary">${browserLabel}</button>
		</div>
	</div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		const frame = document.getElementById('htools-frame');
		const targetOrigin = ${JSON.stringify(origin)};
		const terminalPrefs = ${JSON.stringify(terminalPrefs)};
		let localBridge;
		let frameReady = false;
		const timer = ${browserSignIn} ? undefined : setTimeout(() => {
			document.getElementById('status').classList.add('timed-out');
			document.getElementById('loading').hidden = true;
			document.getElementById('timeout').hidden = false;
			document.getElementById('actions').hidden = false;
		}, 12000);
		document.getElementById('reload').onclick = () => vscode.postMessage({ type: 'reload' });
		document.getElementById('open-external').onclick = () => vscode.postMessage({ type: 'openExternal' });
		function collectThemeVars() {
			const cs = getComputedStyle(document.documentElement);
			const vars = {};
			for (let i = 0; i < cs.length; i++) {
				const prop = cs[i];
				if (prop.startsWith('--vscode-')) {
					const val = cs.getPropertyValue(prop).trim();
					if (val) {
						vars[prop] = val;
					}
				}
			}
			const isLight = document.body.classList.contains('vscode-light') || document.body.classList.contains('vscode-high-contrast-light');
			return { type: 'vshoon-theme', isLight, vars, terminalPrefs };
		}
		function pushBridgeInfo() {
			if (frameReady && frame.contentWindow && localBridge) {
				frame.contentWindow.postMessage({ type: 'vshoon-local-bridge', url: localBridge.url, token: localBridge.token }, targetOrigin);
			}
		}
		function pushTheme() {
			if (frame && frame.contentWindow) {
				frame.contentWindow.postMessage(collectThemeVars(), targetOrigin);
			}
		}
		frame.addEventListener('load', pushTheme);
		window.addEventListener('message', event => {
			if (event.source === frame.contentWindow && event.origin === targetOrigin && event.data?.type === 'htools-ready') {
				frameReady = true;
				clearTimeout(timer);
				document.getElementById('status').hidden = true;
				pushTheme();
				pushBridgeInfo();
			} else if (event.source !== frame.contentWindow && event.origin === window.origin && event.data?.type === 'bridgeReady') {
				localBridge = event.data.info;
				pushBridgeInfo();
			}
		});
		frame.src = frame.dataset.src;
		vscode.postMessage({ type: 'requestBridge' });
		const observer = new MutationObserver(pushTheme);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
		observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
	</script>
</body>
</html>`;
	}

	private renderConnectionStatus(panel: vscode.WebviewPanel, serverUrl: string, checking: boolean): void {
		const nonce = randomBytes(16).toString('hex');
		const title = escapeHtml(checking
			? vscode.l10n.t("Opening Htools…")
			: vscode.l10n.t("Cannot connect to Htools server ({0}).", serverUrl));
		const hint = escapeHtml(vscode.l10n.t("Check the Htools server URL. The local Node.js server uses port 3080 and Docker Compose uses port 3030."));
		const reloadLabel = escapeHtml(vscode.l10n.t("Reload"));
		const configLabel = escapeHtml(vscode.l10n.t("Configure Server URL"));
		const browserLabel = escapeHtml(vscode.l10n.t("Open in Browser"));

		panel.webview.html = `<!DOCTYPE html>
<html lang="ko">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
	<style>
		html, body {
			margin: 0;
			padding: 0;
			width: 100%;
			height: 100%;
			display: flex;
			align-items: center;
			justify-content: center;
			background: var(--vscode-editor-background);
			color: var(--vscode-editor-foreground);
			font-family: var(--vscode-font-family);
		}
		.box {
			max-width: 460px;
			padding: 28px;
			border-radius: 10px;
			border: 1px solid var(--vscode-panel-border);
			background: var(--vscode-sideBar-background);
			text-align: center;
		}
		h2 { margin: 0 0 10px; font-size: 16px; }
		p { margin: 0 0 18px; color: var(--vscode-descriptionForeground); line-height: 1.5; font-size: 13px; }
		.actions { display: flex; gap: 8px; justify-content: center; flex-wrap: wrap; }
		button {
			border: 1px solid var(--vscode-button-border, transparent);
			background: var(--vscode-button-secondaryBackground);
			color: var(--vscode-button-secondaryForeground);
			padding: 6px 14px;
			border-radius: 5px;
			cursor: pointer;
			font: inherit;
		}
		button.primary {
			background: var(--vscode-button-background);
			color: var(--vscode-button-foreground);
		}
	</style>
</head>
<body>
	<div class="box">
		<h2 role="status">${title}</h2>
		${checking ? '' : `<p>${hint}</p>
		<div class="actions">
			<button type="button" class="primary" id="btn-reload">${reloadLabel}</button>
			<button type="button" id="btn-config">${configLabel}</button>
			<button type="button" id="btn-browser">${browserLabel}</button>
		</div>`}
	</div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		document.getElementById('btn-reload')?.addEventListener('click', () => vscode.postMessage({ type: 'reload' }));
		document.getElementById('btn-config')?.addEventListener('click', () => vscode.postMessage({ type: 'configure' }));
		document.getElementById('btn-browser')?.addEventListener('click', () => vscode.postMessage({ type: 'openExternal' }));
	</script>
</body>
</html>`;
	}
}

class HtoolsLauncherViewProvider implements vscode.WebviewViewProvider {
	constructor(private readonly controller: HtoolsAppController) { }

	resolveWebviewView(webviewView: vscode.WebviewView): void {
		webviewView.webview.options = { enableScripts: true };
		const nonce = randomBytes(16).toString('hex');
		const info = escapeHtml(vscode.l10n.t("Htools opens in full-screen main view."));
		const openLabel = escapeHtml(vscode.l10n.t("Open Full-Screen View"));
		const configLabel = escapeHtml(vscode.l10n.t("Configure Server URL"));

		webviewView.webview.html = `<!DOCTYPE html>
<html lang="ko">
<head>
	<meta charset="UTF-8">
	<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
	<style>
		body { padding: 14px; font-family: var(--vscode-font-family); color: var(--vscode-foreground); }
		p { margin: 0 0 12px; font-size: 12.5px; color: var(--vscode-descriptionForeground); }
		.stack { display: flex; flex-direction: column; gap: 8px; }
		button {
			border: 0; border-radius: 5px; padding: 7px 10px; cursor: pointer; font: inherit;
			background: var(--vscode-button-secondaryBackground); color: var(--vscode-button-secondaryForeground);
		}
		button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
	</style>
</head>
<body>
	<p>${info}</p>
	<div class="stack">
		<button type="button" class="primary" id="open">${openLabel}</button>
		<button type="button" id="cfg">${configLabel}</button>
	</div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		document.getElementById('open').addEventListener('click', () => vscode.postMessage({ type: 'open' }));
		document.getElementById('cfg').addEventListener('click', () => vscode.postMessage({ type: 'configure' }));
	</script>
</body>
</html>`;

		const msgSub = webviewView.webview.onDidReceiveMessage(async (msg: { type?: string }) => {
			if (msg?.type === 'open') {
				await this.controller.openFullscreen();
			} else if (msg?.type === 'configure') {
				await this.controller.configureServerUrl();
			}
		});
		const visSub = webviewView.onDidChangeVisibility(() => {
			if (webviewView.visible) {
				void this.controller.openFullscreen();
			}
		});
		webviewView.onDidDispose(() => {
			msgSub.dispose();
			visSub.dispose();
		});

		// Activity bar click resolves the launcher view: immediately open full-screen Htools and hide panels.
		if (webviewView.visible) {
			void this.controller.openFullscreen();
		}
	}
}

export function activate(context: vscode.ExtensionContext): void {
	const controller = new HtoolsAppController();
	const launcher = new HtoolsLauncherViewProvider(controller);

	context.subscriptions.push(
		controller,
		vscode.window.registerWebviewViewProvider(LAUNCHER_VIEW_ID, launcher),
		vscode.commands.registerCommand('vshoon.htools.open', () => controller.openFullscreen()),
		vscode.commands.registerCommand('vshoon.htools.reload', () => controller.reload()),
		vscode.commands.registerCommand('vshoon.htools.openInBrowser', () => controller.openInBrowser()),
		vscode.commands.registerCommand('vshoon.htools.configure', () => controller.configureServerUrl())
	);
}
