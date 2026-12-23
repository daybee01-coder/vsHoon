/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { LocalWslBridgeServer } from './localWslBridge';
import { buildHtoolsEmbedUrl, DEFAULT_HTOOLS_URL, extractHtoolsOrigin, normalizeHtoolsServerUrl } from './url';

const APP_VIEW_TYPE = 'vshoon.htools.app';
const LAUNCHER_VIEW_ID = 'vshoon.htools.launcher';

function getServerUrl(): string {
	const raw = vscode.workspace.getConfiguration('vshoon.htools').get<string>('serverUrl', DEFAULT_HTOOLS_URL);
	return normalizeHtoolsServerUrl(raw) ?? DEFAULT_HTOOLS_URL;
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

async function checkServerReachable(baseUrl: string): Promise<boolean> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), 2500);
	try {
		const res = await fetch(`${baseUrl}/api/health`, { signal: controller.signal });
		return res.ok;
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
	private opening = false;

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
	async openFullscreen(): Promise<void> {
		if (this.opening) {
			return;
		}
		this.opening = true;
		try {
			if (this.panel) {
				this.panel.reveal(vscode.ViewColumn.One, false);
			} else {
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
					}
				});
				panel.onDidDispose(() => {
					msgSub.dispose();
					if (this.panel === panel) {
						this.panel = undefined;
					}
				});
				await this.renderPanel(panel);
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

	async refreshPanel(): Promise<void> {
		if (!this.panel) {
			return;
		}
		await this.renderPanel(this.panel);
	}

	async openInBrowser(): Promise<void> {
		const url = getServerUrl();
		await vscode.env.openExternal(vscode.Uri.parse(url));
	}

	async configureServerUrl(): Promise<void> {
		const current = getServerUrl();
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
		await vscode.workspace.getConfiguration('vshoon.htools').update('serverUrl', normalized, vscode.ConfigurationTarget.Global);
		await this.refreshPanel();
	}

	private async renderPanel(panel: vscode.WebviewPanel): Promise<void> {
		const serverUrl = getServerUrl();
		const embedUrl = buildHtoolsEmbedUrl(serverUrl, getEmbedTheme());
		const origin = extractHtoolsOrigin(serverUrl);
		const nonce = randomBytes(16).toString('hex');
		const reachable = await checkServerReachable(serverUrl);
		const localBridgeInfo = await this.localBridge.ensureStarted().catch(() => undefined);
		const termCfg = vscode.workspace.getConfiguration('terminal.integrated');
		const editorCfg = vscode.workspace.getConfiguration('editor');
		const vsshTermCfg = vscode.workspace.getConfiguration('vssh.terminal');
		const terminalPrefs = {
			fontFamily: (vsshTermCfg.get<string>('fontFamily') || termCfg.get<string>('fontFamily') || editorCfg.get<string>('fontFamily') || '').trim(),
			fontSize: Number(vsshTermCfg.get<number>('fontSize') || termCfg.get<number>('fontSize') || 14),
			lineHeight: Number(termCfg.get<number>('lineHeight') || 1),
			minimumContrastRatio: Number(termCfg.get<number>('minimumContrastRatio') ?? 4.5)
		};

		if (reachable) {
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
	</style>
</head>
<body>
	<iframe id="htools-frame" src="${escapeHtml(embedUrl)}" allow="clipboard-read; clipboard-write" title="Htools"></iframe>
	<script nonce="${nonce}">
		const frame = document.getElementById('htools-frame');
		const targetOrigin = ${JSON.stringify(origin)};
		const terminalPrefs = ${JSON.stringify(terminalPrefs)};
		const localBridge = ${JSON.stringify(localBridgeInfo ?? null)};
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
			if (frame && frame.contentWindow && localBridge) {
				frame.contentWindow.postMessage({ type: 'vshoon-local-bridge', url: localBridge.url, token: localBridge.token }, targetOrigin);
			}
		}
		function pushTheme() {
			if (frame && frame.contentWindow) {
				frame.contentWindow.postMessage(collectThemeVars(), targetOrigin);
			}
		}
		frame.addEventListener('load', () => { pushTheme(); pushBridgeInfo(); });
		window.addEventListener('message', event => {
			if (event.origin === targetOrigin && event.data && event.data.type === 'htools-ready') {
				pushTheme();
				pushBridgeInfo();
			}
		});
		const observer = new MutationObserver(pushTheme);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
		observer.observe(document.body, { attributes: true, attributeFilter: ['class'] });
	</script>
</body>
</html>`;
			return;
		}

		const title = escapeHtml(vscode.l10n.t("Cannot connect to Htools server ({0}).", serverUrl));
		const hint = escapeHtml(vscode.l10n.t("Start the Htools Node.js server on port 3080 or update the server URL in settings."));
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
		<h2>${title}</h2>
		<p>${hint}</p>
		<div class="actions">
			<button type="button" class="primary" id="btn-reload">${reloadLabel}</button>
			<button type="button" id="btn-config">${configLabel}</button>
			<button type="button" id="btn-browser">${browserLabel}</button>
		</div>
	</div>
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		document.getElementById('btn-reload').addEventListener('click', () => vscode.postMessage({ type: 'reload' }));
		document.getElementById('btn-config').addEventListener('click', () => vscode.postMessage({ type: 'configure' }));
		document.getElementById('btn-browser').addEventListener('click', () => vscode.postMessage({ type: 'openExternal' }));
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
		vscode.commands.registerCommand('vshoon.htools.reload', () => controller.refreshPanel()),
		vscode.commands.registerCommand('vshoon.htools.openInBrowser', () => controller.openInBrowser()),
		vscode.commands.registerCommand('vshoon.htools.configure', () => controller.configureServerUrl())
	);
}
