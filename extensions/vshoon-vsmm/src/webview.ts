/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

export function configureWebview(webview: vscode.Webview, extensionUri: vscode.Uri, entry: 'editor' | 'tree' | 'converter', labels: Record<string, string>): void {
	const media = vscode.Uri.joinPath(extensionUri, 'media');
	webview.options = { enableScripts: true, localResourceRoots: [media] };
	const nonce = randomBytes(16).toString('base64');
	const uri = (file: string) => webview.asWebviewUri(vscode.Uri.joinPath(media, file));
	const text = JSON.stringify(labels).replace(/</g, '\\u003c');
	const resourcePolicy = entry === 'editor'
		? 'style-src \'unsafe-inline\' ' + webview.cspSource + '; img-src https: data:; media-src https:; font-src ' + webview.cspSource
		: entry === 'converter'
			? 'style-src ' + webview.cspSource + '; img-src https: data:'
			: 'style-src ' + webview.cspSource;
	webview.html = [
		'<!DOCTYPE html>',
		'<html lang="' + vscode.env.language + '">',
		'<head>',
		'<meta charset="utf-8">',
		'<meta name="viewport" content="width=device-width, initial-scale=1">',
		'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'nonce-' + nonce + '\'; ' + resourcePolicy + '">',
		'<link rel="stylesheet" href="' + uri(entry + '.css') + '">',
		'</head>',
		'<body>',
		'<main id="app"></main>',
		'<script type="application/json" id="labels" nonce="' + nonce + '">' + text + '</script>',
		'<script type="module" nonce="' + nonce + '" src="' + uri(entry + '.js') + '"></script>',
		'</body>',
		'</html>'
	].join('\n');
}
