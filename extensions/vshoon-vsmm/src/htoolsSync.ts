/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createHash } from 'node:crypto';
import type { NotesMeta } from './hierarchy';

export const DEFAULT_HTOOLS_SERVER_URL = 'http://127.0.0.1:3080';

export interface HtoolsSyncSettings {
	readonly enabled: boolean;
	readonly serverUrl: string;
	readonly apiToken: string;
}

export interface RemoteNotePayload {
	readonly id: string;
	readonly uid: string;
	readonly name: string;
	readonly format: 'markdown' | 'text';
	readonly content: string;
	readonly mtimeMs: number;
	readonly rev: string;
}

export interface RemoteManifestEntry {
	readonly id: string;
	readonly uid: string;
	readonly name: string;
	readonly format: 'markdown' | 'text';
	readonly mtimeMs: number;
	readonly size: number;
	readonly rev: string;
}

export interface RemoteSyncManifest {
	readonly meta: NotesMeta;
	readonly files: readonly RemoteManifestEntry[];
	readonly serverTime: number;
}

export function normalizeHtoolsSyncUrl(raw: string | undefined): string {
	const trimmed = typeof raw === 'string' ? raw.trim() : '';
	if (!trimmed) {
		return DEFAULT_HTOOLS_SERVER_URL;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return DEFAULT_HTOOLS_SERVER_URL;
		}
		return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
	} catch {
		return DEFAULT_HTOOLS_SERVER_URL;
	}
}

export function contentRevisionHash(content: string): string {
	return createHash('sha256').update(content, 'utf8').digest('hex');
}

export function normalizeNoteContentForCompare(content: string): string {
	return content.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
}

export function normalizedContentRevisionHash(content: string): string {
	return contentRevisionHash(normalizeNoteContentForCompare(content));
}

/**
 * Decides whether a focus-in check should ask the user to reload a note from saved storage.
 * Only prompts when saved storage actually changed since the last known baseline AND differs
 * from the currently open document (ignoring BOM and CRLF/LF differences).
 */
export function shouldPromptExternalReload(
	currentContent: string,
	latestContent: string,
	options?: { readonly baselineRev?: string; readonly ignoredRev?: string }
): { changed: boolean; latestRev: string } {
	const latestRev = normalizedContentRevisionHash(latestContent);
	const currentRev = normalizedContentRevisionHash(currentContent);
	if (currentRev === latestRev) {
		return { changed: false, latestRev };
	}
	if (options?.baselineRev && options.baselineRev === latestRev) {
		return { changed: false, latestRev };
	}
	if (options?.ignoredRev && options.ignoredRev === latestRev) {
		return { changed: false, latestRev };
	}
	return { changed: true, latestRev };
}

export class VsmmHtoolsSyncClient {
	private readonly timeoutMs: number;

	constructor(
		private readonly getSettings: () => HtoolsSyncSettings,
		timeoutMs = 8000
	) {
		this.timeoutMs = timeoutMs;
	}

	isEnabled(): boolean {
		return this.getSettings().enabled;
	}

	private buildHeaders(settings: HtoolsSyncSettings): Record<string, string> {
		const headers: Record<string, string> = {
			'Content-Type': 'application/json'
		};
		if (settings.apiToken.trim()) {
			headers['X-Htools-Token'] = settings.apiToken.trim();
		}
		return headers;
	}

	private async request<T>(method: string, path: string, body?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
		const settings = this.getSettings();
		if (!settings.enabled) {
			throw new Error('Htools sync is disabled.');
		}
		const baseUrl = normalizeHtoolsSyncUrl(settings.serverUrl);
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			const res = await fetch(`${baseUrl}${path}`, {
				method,
				headers: this.buildHeaders(settings),
				body: body === undefined ? undefined : JSON.stringify(body),
				signal: controller.signal
			});
			const text = await res.text();
			let parsed: unknown = undefined;
			if (text) {
				try {
					parsed = JSON.parse(text);
				} catch {
					parsed = undefined;
				}
			}
			if (!res.ok) {
				const errMsg = parsed && typeof parsed === 'object' && 'error' in parsed && typeof (parsed as { error?: unknown }).error === 'string'
					? (parsed as { error: string }).error
					: `HTTP ${res.status}`;
				throw new Error(errMsg);
			}
			return parsed as T;
		} finally {
			clearTimeout(timer);
		}
	}

	async pushImage(data: string): Promise<{ url: string }> {
		return this.request('PUT', '/api/vsmm/image', { data }, 120000);
	}

	async pullImage(url: string): Promise<{ data: string }> {
		return this.request('GET', '/api/vsmm/image?url=' + encodeURIComponent(url), undefined, 120000);
	}

	async pushNote(id: string, content: string, meta?: NotesMeta): Promise<{ id: string; rev: string; mtimeMs: number }> {
		return this.request('PUT', '/api/vsmm/note', { id, content, meta, force: true });
	}

	async pushMeta(meta: NotesMeta): Promise<{ meta: NotesMeta; serverTime: number }> {
		return this.request('PUT', '/api/vsmm/meta', { meta });
	}

	async renameNote(oldId: string, newId: string, content: string | undefined, meta: NotesMeta): Promise<{ id: string; rev: string; mtimeMs: number }> {
		return this.request('POST', '/api/vsmm/notes/rename', {
			id: oldId,
			explicitNewId: newId,
			content,
			meta
		});
	}

	async deleteNotes(ids: readonly string[]): Promise<{ deleted: string[]; meta: NotesMeta }> {
		return this.request('POST', '/api/vsmm/notes/delete', {
			ids: [...ids],
			includeSubtree: false
		});
	}

	async pullNote(id: string): Promise<RemoteNotePayload> {
		return this.request('GET', `/api/vsmm/note?id=${encodeURIComponent(id)}`);
	}

	async pullManifest(): Promise<RemoteSyncManifest> {
		return this.request('GET', '/api/vsmm/sync/manifest');
	}
}
