/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/** BlockNote persists only the width. Round once from the original proportions. */
export function imageSize(axis: 'width' | 'height', value: number, naturalWidth: number, naturalHeight: number) {
	const width = axis === 'width' ? value : Math.round(value * naturalWidth / naturalHeight);
	const height = axis === 'height' ? value : Math.round(value * naturalHeight / naturalWidth);
	const maxWidth = Math.max(16384, naturalWidth);
	const maxHeight = Math.round(maxWidth * naturalHeight / naturalWidth);
	const valid = Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0 && width <= maxWidth && height <= maxHeight;
	return { width, height, maxWidth, maxHeight, valid };
}
