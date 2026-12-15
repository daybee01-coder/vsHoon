/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import assert from 'assert';
import { ensureNoDisposablesAreLeakedInTestSuite } from '../../../base/test/common/utils.js';
import { ThemeTypeSelector } from '../../../platform/theme/common/theme.js';
import { areVShoonStartWindowThemesEqual, buildVShoonStartWindowThemeCss, inferBaseThemeFromColorThemeName, resolveVShoonStartWindowTheme, toOpaqueHexColor } from '../../common/startWindowTheme.js';

suite('VShoon Start Window Theme', () => {
	ensureNoDisposablesAreLeakedInTestSuite();

	test('prefers a live Workbench theme over stale persisted or splash colors', () => {
		const resolved = resolveVShoonStartWindowTheme({
			liveTheme: {
				baseTheme: ThemeTypeSelector.VS,
				background: '#fdf6e3',
				foreground: '#657b83',
				customTitleBar: true,
				colors: {
					titleBarBackground: '#eee8d5',
					titleBarForeground: '#586e75',
					buttonBackground: '#268bd2'
				}
			},
			splash: {
				baseTheme: ThemeTypeSelector.VS_DARK,
				colorInfo: { background: '#1f1f1f', foreground: '#cccccc' }
			},
			backgroundColor: '#1f1f1f',
			colorScheme: { dark: true, highContrast: false },
			autoDetectColorScheme: false,
			autoDetectHighContrast: true,
			customTitleBar: true
		});

		assert.deepStrictEqual(resolved, {
			baseTheme: ThemeTypeSelector.VS,
			background: '#fdf6e3',
			foreground: '#657b83',
			customTitleBar: true,
			colors: {
				titleBarBackground: '#eee8d5',
				titleBarForeground: '#586e75',
				buttonBackground: '#268bd2'
			}
		});
	});

	test('infers light theme from workbench.colorTheme when windowSplash is missing instead of defaulting to black', () => {
		const resolved = resolveVShoonStartWindowTheme({
			configuredColorTheme: 'Default Light Modern',
			backgroundColor: '#1F1F1F',
			colorScheme: { dark: true, highContrast: false },
			autoDetectColorScheme: false,
			autoDetectHighContrast: true,
			customTitleBar: true
		});

		assert.deepStrictEqual(resolved, {
			baseTheme: ThemeTypeSelector.VS,
			background: '#FFFFFF',
			foreground: '#3B3B3B',
			customTitleBar: true,
			colors: undefined
		});
		assert.strictEqual(inferBaseThemeFromColorThemeName('Solarized Light'), ThemeTypeSelector.VS);
		assert.strictEqual(inferBaseThemeFromColorThemeName('Default High Contrast Light'), ThemeTypeSelector.HC_LIGHT);
	});

	test('invalidates stored VShoon theme when splash reflects a newer theme', () => {
		const resolved = resolveVShoonStartWindowTheme({
			storedTheme: {
				baseTheme: ThemeTypeSelector.VS_DARK,
				background: '#1f1f1f',
				foreground: '#cccccc',
				customTitleBar: true,
				colors: { buttonBackground: '#0078d4' }
			},
			splash: {
				baseTheme: ThemeTypeSelector.VS,
				colorInfo: {
					background: '#ffffff',
					foreground: '#3b3b3b',
					titleBarBackground: '#f8f8f8'
				}
			},
			backgroundColor: '#ffffff',
			colorScheme: { dark: true, highContrast: false },
			autoDetectColorScheme: false,
			autoDetectHighContrast: true,
			customTitleBar: true
		});

		assert.deepStrictEqual(resolved, {
			baseTheme: ThemeTypeSelector.VS,
			background: '#ffffff',
			foreground: '#3b3b3b',
			customTitleBar: true,
			colors: {
				titleBarBackground: '#f8f8f8'
			}
		});
	});

	test('normalizes colors to opaque hex and generates sanitized CSS declarations', () => {
		assert.deepStrictEqual(
			[
				toOpaqueHexColor('#fff', '#000000'),
				toOpaqueHexColor('#112233aa', '#000000'),
				toOpaqueHexColor('#11223300', '#FFFFFF'),
				toOpaqueHexColor('rgb(248, 248, 248)', '#000000'),
				toOpaqueHexColor('rgba(0, 0, 0, 0)', '#FFFFFF'),
				toOpaqueHexColor('expression(alert(1))', '#FFFFFF')
			],
			['#FFFFFF', '#112233', '#FFFFFF', '#F8F8F8', '#FFFFFF', '#FFFFFF']
		);

		const css = buildVShoonStartWindowThemeCss({
			baseTheme: ThemeTypeSelector.VS,
			background: '#ffffff',
			foreground: '#3b3b3b',
			customTitleBar: true,
			colors: {
				titleBarBackground: '#f8f8f8',
				buttonBackground: 'invalid;color:red'
			}
		});

		assert.strictEqual(css, ':root, :root[data-vscode-theme] { --vscode-editor-background: #ffffff; --vscode-foreground: #3b3b3b; --vscode-titleBar-activeBackground: #f8f8f8; }');
	});

	test('compares resolved themes by value to avoid redundant window and CSS updates', () => {
		const themeA = {
			baseTheme: ThemeTypeSelector.VS_DARK,
			background: '#1f1f1f',
			foreground: '#cccccc',
			customTitleBar: true,
			colors: { titleBarBackground: '#181818', buttonBackground: '#0078d4' }
		};
		const themeB = {
			baseTheme: ThemeTypeSelector.VS_DARK,
			background: '#1f1f1f',
			foreground: '#cccccc',
			customTitleBar: true,
			colors: { titleBarBackground: '#181818', buttonBackground: '#0078d4' }
		};
		const themeC = {
			...themeA,
			colors: { titleBarBackground: '#181818', buttonBackground: '#268bd2' }
		};

		assert.deepStrictEqual([
			areVShoonStartWindowThemesEqual(themeA, themeB),
			areVShoonStartWindowThemesEqual(themeA, themeC),
			areVShoonStartWindowThemesEqual(themeA, undefined)
		], [true, false, false]);
	});
});
