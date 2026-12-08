/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Schemas } from '../../base/common/network.js';
import { basename } from '../../base/common/resources.js';
import { URI } from '../../base/common/uri.js';

const VSMM_FILE_PREFIX_REGEX = /^(?<prefix>vsmm_[0-9a-f]{8}__)(?<rest>.+)$/i;
const VSMM_NOTE_EXTENSION_REGEX = /(?:\.vsmm\.md|\.vsmm|\.md|\.txt)$/i;

/**
 * Strips VSMM's unique on-disk filename prefix (`vsmm_<8-hex>__`) from a note filename
 * while preserving the display name and extension.
 */
export function stripVsmmNoteFilePrefix(fileName: string): string {
	const match = VSMM_FILE_PREFIX_REGEX.exec(fileName);
	if (!match?.groups) {
		return fileName;
	}
	const rest = match.groups.rest;
	const extensionMatch = VSMM_NOTE_EXTENSION_REGEX.exec(rest);
	if (!extensionMatch) {
		return fileName;
	}
	const stem = rest.slice(0, rest.length - extensionMatch[0].length);
	return stem ? rest : fileName;
}

/**
 * Returns the clean display filename for a prefixed VSMM note resource (e.g. `회의록.vsmm` or `회의록.txt`),
 * or `undefined` when the resource does not carry a VSMM unique prefix.
 */
export function getVsmmDisplayFileName(resource: URI): string | undefined {
	if (resource.scheme !== Schemas.file) {
		return undefined;
	}
	const base = basename(resource);
	const stripped = stripVsmmNoteFilePrefix(base);
	return stripped !== base ? stripped : undefined;
}
