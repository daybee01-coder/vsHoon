/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export const DEFAULT_HTOOLS_URL = 'http://127.0.0.1:3080';
const PRODUCTION_HTOOLS_ORIGIN = 'https://htools.shoonyee.com';
const LOCAL_DOCKER_HTOOLS_URL = 'http://127.0.0.1:3030';

/** Let the webview open HTTPS servers directly and probe ports for local HTTP setups. */
export async function findHtoolsServer(
	baseUrl: string,
	useDefault: boolean,
	isReachable: (url: string, verifyHtools: boolean) => Promise<boolean>
): Promise<string | undefined> {
	if (new URL(baseUrl).protocol === 'https:') {
		return baseUrl;
	}
	if (await isReachable(baseUrl, false)) {
		return baseUrl;
	}
	if (useDefault && baseUrl === DEFAULT_HTOOLS_URL && await isReachable(LOCAL_DOCKER_HTOOLS_URL, true)) {
		return LOCAL_DOCKER_HTOOLS_URL;
	}
	return undefined;
}

/**
 * Normalizes a configured Htools server URL to an origin + optional base path without trailing slash.
 * Returns undefined if the input is not a valid http:// or https:// URL.
 */
export function normalizeHtoolsServerUrl(raw: string | undefined): string | undefined {
	const trimmed = typeof raw === 'string' ? raw.trim() : '';
	if (!trimmed) {
		return undefined;
	}
	try {
		const parsed = new URL(trimmed);
		if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
			return undefined;
		}
		const normalizedPath = parsed.pathname.replace(/\/+$/, '');
		return `${parsed.origin}${normalizedPath}`;
	} catch {
		return undefined;
	}
}

/**
 * Builds the iframe URL embedded inside vs Hoon's full-screen Htools webview.
 */
export function buildHtoolsEmbedUrl(baseUrl: string, theme: 'dark' | 'light' | undefined): string {
	const normalized = normalizeHtoolsServerUrl(baseUrl) ?? DEFAULT_HTOOLS_URL;
	const url = new URL(`${normalized}/`);
	url.searchParams.set('embed', 'vshoon');
	if (theme) {
		url.searchParams.set('theme', theme);
	}
	return url.toString();
}

/** Selects top-level navigation for production and other Cloudflare Access deployments. */
export async function shouldOpenHtoolsInIntegratedBrowser(baseUrl: string, request = fetch): Promise<boolean> {
	const url = new URL(baseUrl);
	if (url.origin === PRODUCTION_HTOOLS_ORIGIN) {
		return true;
	}
	if (url.protocol !== 'https:') {
		return false;
	}
	try {
		const embedUrl = buildHtoolsEmbedUrl(baseUrl, undefined);
		const response = await request(embedUrl, { redirect: 'manual', signal: AbortSignal.timeout(2500) });
		void response.body?.cancel().catch(() => undefined);
		const location = response.headers.get('location');
		if (!location || ![301, 302, 303, 307, 308].includes(response.status)) {
			return false;
		}
		const destination = new URL(location, embedUrl);
		return destination.protocol === 'https:'
			&& destination.hostname.endsWith('.cloudflareaccess.com')
			&& destination.pathname.startsWith('/cdn-cgi/access/login/');
	} catch {
		return false;
	}
}

/**
 * Extracts the CSP frame-src origin for the configured Htools server.
 */
export function extractHtoolsOrigin(baseUrl: string): string {
	const normalized = normalizeHtoolsServerUrl(baseUrl) ?? DEFAULT_HTOOLS_URL;
	return new URL(normalized).origin;
}
