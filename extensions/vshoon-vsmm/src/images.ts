/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { maxImageBytes } from './imageLimit';

export { maxImageBytes } from './imageLimit';
const prefix = '.vsmm-assets/';
const imagePath = /^\.vsmm-assets\/[a-f0-9]{64}\.(?:png|jpeg|gif|webp)$/;

function identify(bytes: Buffer): string {
	const signature = bytes.subarray(0, 12).toString('hex');
	const format = signature.startsWith('89504e470d0a1a0a') ? 'png'
		: signature.startsWith('ffd8ff') ? 'jpeg'
		: /^47494638(?:37|39)61/.test(signature) ? 'gif'
		: /^52494646.{8}57454250/.test(signature) ? 'webp' : undefined;
	if (!format || bytes.length > maxImageBytes) {
		throw new Error('Invalid image');
	}
	return prefix + createHash('sha256').update(bytes).digest('hex') + '.' + format;
}

async function imageDirectory(root: string): Promise<string> {
	const directory = join(root, prefix.slice(0, -1));
	await mkdir(directory, { recursive: true });
	if (!(await lstat(directory)).isDirectory()) {
		throw new Error('Invalid image directory');
	}
	return directory;
}

export async function saveImage(root: string, data: string, expected?: string): Promise<string> {
	if (typeof data !== 'string' || data.length > Math.ceil(maxImageBytes / 3) * 4) {
		throw new Error('Invalid image size');
	}
	const bytes = Buffer.from(data, 'base64');
	const url = identify(bytes);
	if (expected !== undefined && url !== expected) {
		throw new Error('Image checksum mismatch');
	}
	const file = join(await imageDirectory(root), url.slice(prefix.length));
	try {
		await writeFile(file, bytes, { flag: 'wx' });
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
			throw error;
		}
		await readImage(root, url);
	}
	return url;
}

export async function readImage(root: string, url: string): Promise<string> {
	if (typeof url !== 'string' || !imagePath.test(url)) {
		throw new Error('Invalid image path');
	}
	const file = join(await imageDirectory(root), url.slice(prefix.length));
	const info = await lstat(file);
	if (!info.isFile() || info.size > maxImageBytes) {
		throw new Error('Invalid image file');
	}
	const bytes = await readFile(file);
	if (identify(bytes) !== url) {
		throw new Error('Image checksum mismatch');
	}
	return bytes.toString('base64');
}

export function imageReferences(content: string): Set<string> {
	return new Set(content.match(/\.vsmm-assets\/[a-f0-9]{64}\.(?:png|jpeg|gif|webp)\b/g));
}
