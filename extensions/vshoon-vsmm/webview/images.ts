/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { maxImageBytes } from '../src/imageLimit';

export const imageFileTypes = 'image/png,image/jpeg,image/webp,image/gif';

export function supportedImage(file: File): boolean {
	return file.size <= maxImageBytes && imageFileTypes.split(',').includes(file.type);
}

/** Keep portable asset paths in BlockNote and resolve them only for display. */
export function imageOptions(save: (data: string) => Promise<string>, read: (url: string) => Promise<string>, report: () => void) {
	return {
		async uploadFile(file: File): Promise<string | Record<string, never>> {
			try {
				if (!supportedImage(file)) {
					throw new Error('Invalid image');
				}
				const data = await new Promise<string>((resolve, reject) => {
					const reader = new FileReader();
					reader.onload = () => resolve(String(reader.result).split(',')[1]);
					reader.onerror = () => reject(reader.error);
					reader.readAsDataURL(file);
				});
				return await save(data);
			} catch {
				// BlockNote does not catch rejected clipboard uploads. Preserve the block for retry.
				report();
				return {};
			}
		},
		async resolveFileUrl(url: string): Promise<string> {
			if (!/^\.vsmm-assets\/[a-f0-9]{64}\.(png|jpeg|gif|webp)$/.test(url)) {
				return url;
			}
			return 'data:image/' + url.split('.').pop() + ';base64,' + await read(url);
		}
	};
}
