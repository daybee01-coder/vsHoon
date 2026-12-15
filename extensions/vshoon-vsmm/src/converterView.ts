/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import * as vscode from 'vscode';
import { errorText } from './notes';
import type { ConverterRequest, ConverterResponse } from './protocol';
import { configureWebview } from './webview';

export const converterViewType = 'vshoon.vsmm.converter';

export interface ConverterHost {
	readonly hasFolder: () => boolean;
	readonly saveMarkdownNote: (markdown: string) => Promise<void>;
	readonly saveTextNote: (text: string) => Promise<void>;
}

export class ConverterView implements vscode.Disposable {
	private panel: vscode.WebviewPanel | undefined;
	private panelDisposables: vscode.Disposable | undefined;

	constructor(private readonly extensionUri: vscode.Uri, private readonly host: ConverterHost) { }

	dispose(): void {
		const panel = this.panel;
		this.panel = undefined;
		this.panelDisposables?.dispose();
		this.panelDisposables = undefined;
		panel?.dispose();
	}

	open(): void {
		if (this.panel) {
			this.panel.reveal(this.panel.viewColumn ?? vscode.ViewColumn.Active);
			void this.panel.webview.postMessage({ type: 'init', hasFolder: this.host.hasFolder() } satisfies ConverterResponse);
			return;
		}

		const panel = vscode.window.createWebviewPanel(
			converterViewType,
			vscode.l10n.t("Template Converter"),
			vscode.ViewColumn.Active,
			{ retainContextWhenHidden: true }
		);
		this.panel = panel;
		const send = (message: ConverterResponse) => {
			void panel.webview.postMessage(message);
		};
		const messages = panel.webview.onDidReceiveMessage(async (request: ConverterRequest) => {
			if (!request || typeof request !== 'object') {
				return;
			}
			try {
				switch (request.type) {
					case 'ready':
						send({ type: 'init', hasFolder: this.host.hasFolder() });
						break;
					case 'copy':
						if (typeof request.text === 'string') {
							await vscode.env.clipboard.writeText(request.text);
							void vscode.window.showInformationMessage(vscode.l10n.t("Converted result copied to the clipboard."));
						}
						break;
					case 'saveNote': {
						const content = typeof request.content === 'string' ? request.content : request.markdown;
						if (typeof content === 'string') {
							if (request.format === 'text') {
								await this.host.saveTextNote(content);
							} else {
								await this.host.saveMarkdownNote(content);
							}
						}
						break;
					}
				}
			} catch (error) {
				void vscode.window.showErrorMessage(vscode.l10n.t("VSMM: {0}", errorText(error)));
			}
		});
		const dispose = panel.onDidDispose(() => {
			messages.dispose();
			dispose.dispose();
			if (this.panel === panel) {
				this.panel = undefined;
				this.panelDisposables = undefined;
			}
		});
		this.panelDisposables = vscode.Disposable.from(messages, dispose);
		configureWebview(panel.webview, this.extensionUri, 'converter', {
			title: vscode.l10n.t("Template Converter"),
			sourceTemplate: vscode.l10n.t("Source Template"),
			targetTemplate: vscode.l10n.t("Target Template"),
			swap: vscode.l10n.t("Swap Direction"),
			preserveAscii: vscode.l10n.t("Keep ASCII"),
			codeView: vscode.l10n.t("Code"),
			previewView: vscode.l10n.t("Preview"),
			copy: vscode.l10n.t("Copy Result"),
			copied: vscode.l10n.t("Copied"),
			saveNote: vscode.l10n.t("Save as Note"),
			clear: vscode.l10n.t("Clear"),
			format_html: 'HTML',
			format_md: 'Markdown',
			format_text: vscode.l10n.t("Text"),
			format_unicode: vscode.l10n.t("Unicode"),
			format_json: vscode.l10n.t("JSON Object"),
			placeholder_html: vscode.l10n.t("Enter HTML content here…"),
			placeholder_md: vscode.l10n.t("Enter Markdown content here…"),
			placeholder_text: vscode.l10n.t("Enter plain text, key: value pairs, or TSV data here…"),
			placeholder_unicode: vscode.l10n.t("Enter Unicode escapes (e.g. \\uAC00\\uB098\\uB2E4)…"),
			placeholder_json: vscode.l10n.t("Enter JSON object here…"),
			outputPlaceholder: vscode.l10n.t("Converted output appears here."),
			previewEmpty: vscode.l10n.t("Nothing to preview yet."),
			charsUnit: vscode.l10n.t("chars"),
			linesUnit: vscode.l10n.t("lines")
		});
	}
}
