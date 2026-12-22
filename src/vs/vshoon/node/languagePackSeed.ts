/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { join } from '../../base/common/path.js';

/**
 * The part of a language pack manifest that the index is built from.
 */
export interface IVShoonLocalizationManifest {
	readonly name?: string;
	readonly publisher?: string;
	readonly version?: string;
	readonly contributes?: {
		readonly localizations?: readonly {
			readonly languageId?: string;
			readonly languageName?: string;
			readonly localizedLanguageName?: string;
			readonly translations?: readonly { readonly id?: string; readonly path?: string }[];
		}[];
	};
}

export interface IVShoonLanguagePack {
	readonly hash: string;
	readonly label: string | undefined;
	readonly extensions: { readonly extensionIdentifier: { readonly id: string }; readonly version: string }[];
	readonly translations: { [id: string]: string };
}

export const VSHOON_LANGUAGE_PACK_PREFIX = 'vshoon-language-pack-';

/**
 * Builds the language pack index entries one manifest contributes.
 *
 * The shape is the one the shared process writes to `languagepacks.json`, so upstream reads it
 * back without knowing VShoon produced it: an extension identifier and version per pack, absolute
 * paths per translation file, and an MD5 over the contributing extensions that names the compiled
 * bundle directory.
 */
export function toVShoonLanguagePacks(manifest: IVShoonLocalizationManifest | undefined, extensionPath: string): { [language: string]: IVShoonLanguagePack } {
	const packs: { [language: string]: IVShoonLanguagePack } = {};
	if (!manifest?.name || !manifest.publisher || !manifest.version) {
		return packs;
	}

	const id = `${manifest.publisher}.${manifest.name}`;
	for (const localization of manifest.contributes?.localizations ?? []) {
		if (typeof localization.languageId !== 'string' || !localization.translations?.length) {
			continue;
		}

		const translations: { [id: string]: string } = {};
		for (const translation of localization.translations) {
			if (typeof translation.id === 'string' && typeof translation.path === 'string') {
				translations[translation.id] = join(extensionPath, translation.path);
			}
		}

		if (Object.keys(translations).length === 0) {
			continue;
		}

		packs[localization.languageId] = {
			// CodeQL [SM04514] Names the compiled bundle directory; it is not a security boundary.
			hash: createHash('md5').update(id).update(manifest.version).digest('hex'),
			label: localization.localizedLanguageName ?? localization.languageName,
			extensions: [{ extensionIdentifier: { id }, version: manifest.version }],
			translations
		};
	}

	return packs;
}

function isSameLanguagePack(a: IVShoonLanguagePack | undefined, b: IVShoonLanguagePack): boolean {
	if (!a || a.hash !== b.hash || a.label !== b.label) {
		return false;
	}
	const aKeys = Object.keys(a.translations ?? {});
	const bKeys = Object.keys(b.translations);
	if (aKeys.length !== bKeys.length) {
		return false;
	}
	return bKeys.every(key => a.translations[key] === b.translations[key]);
}

function isOwnedOnlyByVShoonPack(pack: IVShoonLanguagePack | undefined, shipped: IVShoonLanguagePack): boolean {
	if (!pack?.extensions?.length) {
		return true;
	}
	const shippedId = shipped.extensions[0]?.extensionIdentifier.id;
	return Boolean(shippedId) && pack.extensions.every(ext => ext.extensionIdentifier?.id === shippedId);
}

/**
 * Writes or refreshes the language pack index for VShoon's bundled language packs.
 *
 * The index is normally written by the shared process, which only starts once a workbench window
 * does. A product whose default display language is not English would therefore show its very
 * first screen — the launcher — in English, and stay English until the user had opened a project
 * once and restarted. Also, when VShoon ships updated translations or a portable install is moved
 * to another folder, refreshing any stale VShoon-owned entry here ensures the new translations and
 * paths take effect on the very first launch while leaving user-installed language packs intact.
 */
export async function seedVShoonLanguagePacks(userDataPath: string, builtinExtensionsPath: string): Promise<boolean> {
	let entries: string[];
	try {
		entries = await fs.readdir(builtinExtensionsPath);
	} catch {
		return false;
	}

	const shippedPacks: { [language: string]: IVShoonLanguagePack } = {};
	for (const entry of entries.filter(name => name.startsWith(VSHOON_LANGUAGE_PACK_PREFIX))) {
		const extensionPath = join(builtinExtensionsPath, entry);
		try {
			const manifest = JSON.parse(await fs.readFile(join(extensionPath, 'package.json'), 'utf8')) as IVShoonLocalizationManifest;
			Object.assign(shippedPacks, toVShoonLanguagePacks(manifest, extensionPath));
		} catch {
			continue; // a pack that cannot be read is one the product does without
		}
	}

	if (Object.keys(shippedPacks).length === 0) {
		return false;
	}

	const indexPath = join(userDataPath, 'languagepacks.json');
	let existingPacks: { [language: string]: IVShoonLanguagePack } = {};
	try {
		const raw = await fs.readFile(indexPath, 'utf8');
		const parsed = JSON.parse(raw);
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			existingPacks = parsed as { [language: string]: IVShoonLanguagePack };
		}
	} catch {
		// not written yet or unreadable; seed fresh below
	}

	let changed = false;
	for (const [language, shipped] of Object.entries(shippedPacks)) {
		const current = existingPacks[language];
		if (!current || (isOwnedOnlyByVShoonPack(current, shipped) && !isSameLanguagePack(current, shipped))) {
			existingPacks[language] = shipped;
			changed = true;
		}
	}

	if (!changed) {
		return false;
	}

	try {
		await fs.mkdir(userDataPath, { recursive: true });
		await fs.writeFile(indexPath, JSON.stringify(existingPacks), 'utf8');

		return true;
	} catch {
		return false;
	}
}
