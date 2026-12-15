/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ThemeTypeSelector } from '../../platform/theme/common/theme.js';
import { IColorScheme } from '../../platform/window/common/window.js';

export interface IVShoonStartWindowSplashLike {
	readonly baseTheme?: string;
	readonly colorInfo: {
		readonly background?: string;
		readonly foreground?: string;
		readonly titleBarBackground?: string;
		readonly titleBarBorder?: string;
	};
}

export interface IVShoonStartWindowThemeColors {
	readonly titleBarBackground?: string;
	readonly titleBarForeground?: string;
	readonly titleBarBorder?: string;
	readonly descriptionForeground?: string;
	readonly iconForeground?: string;
	readonly focusBorder?: string;
	readonly listHoverBackground?: string;
	readonly listActiveSelectionBackground?: string;
	readonly listActiveSelectionForeground?: string;
	readonly buttonBackground?: string;
	readonly buttonForeground?: string;
	readonly buttonBorder?: string;
	readonly buttonHoverBackground?: string;
	readonly buttonSecondaryBackground?: string;
	readonly buttonSecondaryForeground?: string;
	readonly buttonSecondaryHoverBackground?: string;
	readonly scrollbarSliderBackground?: string;
	readonly scrollbarSliderHoverBackground?: string;
}

/** The persisted or live Workbench colors needed to keep the launcher visually aligned with the active theme. */
export interface IVShoonStartWindowTheme {
	readonly baseTheme: ThemeTypeSelector;
	readonly background: string;
	readonly foreground: string;
	readonly customTitleBar: boolean;
	readonly colors?: IVShoonStartWindowThemeColors;
}

export interface IVShoonStartWindowThemeInput {
	readonly liveTheme?: IVShoonStartWindowTheme;
	readonly storedTheme?: unknown;
	readonly splash?: IVShoonStartWindowSplashLike;
	readonly storedBaseTheme?: unknown;
	readonly configuredColorTheme?: unknown;
	readonly backgroundColor?: string;
	readonly colorScheme: IColorScheme;
	readonly autoDetectColorScheme: boolean;
	readonly autoDetectHighContrast: boolean;
	readonly customTitleBar: boolean;
}

const CSS_COLOR_PATTERN = /^(?:#[0-9a-fA-F]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\)|transparent)$/;

const COLOR_TOKEN_TO_CSS_VAR: ReadonlyArray<readonly [keyof IVShoonStartWindowThemeColors, string]> = [
	['titleBarBackground', '--vscode-titleBar-activeBackground'],
	['titleBarForeground', '--vscode-titleBar-activeForeground'],
	['titleBarBorder', '--vscode-titleBar-border'],
	['descriptionForeground', '--vscode-descriptionForeground'],
	['iconForeground', '--vscode-icon-foreground'],
	['focusBorder', '--vscode-focusBorder'],
	['listHoverBackground', '--vscode-list-hoverBackground'],
	['listActiveSelectionBackground', '--vscode-list-activeSelectionBackground'],
	['listActiveSelectionForeground', '--vscode-list-activeSelectionForeground'],
	['buttonBackground', '--vscode-button-background'],
	['buttonForeground', '--vscode-button-foreground'],
	['buttonBorder', '--vscode-button-border'],
	['buttonHoverBackground', '--vscode-button-hoverBackground'],
	['buttonSecondaryBackground', '--vscode-button-secondaryBackground'],
	['buttonSecondaryForeground', '--vscode-button-secondaryForeground'],
	['buttonSecondaryHoverBackground', '--vscode-button-secondaryHoverBackground'],
	['scrollbarSliderBackground', '--vscode-scrollbarSlider-background'],
	['scrollbarSliderHoverBackground', '--vscode-scrollbarSlider-hoverBackground']
];

export function sanitizeVShoonCssColor(value: unknown): string | undefined {
	if (typeof value !== 'string') {
		return undefined;
	}
	const trimmed = value.trim();
	return CSS_COLOR_PATTERN.test(trimmed) ? trimmed : undefined;
}

export function getDefaultStartWindowBackground(baseTheme: ThemeTypeSelector): string {
	switch (baseTheme) {
		case ThemeTypeSelector.VS:
			return '#FFFFFF';
		case ThemeTypeSelector.HC_LIGHT:
			return '#FFFFFF';
		case ThemeTypeSelector.HC_BLACK:
			return '#000000';
		default:
			return '#1F1F1F';
	}
}

export function getDefaultStartWindowForeground(baseTheme: ThemeTypeSelector): string {
	switch (baseTheme) {
		case ThemeTypeSelector.VS:
			return '#3B3B3B';
		case ThemeTypeSelector.HC_LIGHT:
			return '#292929';
		case ThemeTypeSelector.HC_BLACK:
			return '#FFFFFF';
		default:
			return '#CCCCCC';
	}
}

export function parseVShoonBaseTheme(raw: unknown): ThemeTypeSelector | undefined {
	if (typeof raw !== 'string') {
		return undefined;
	}
	const token = raw.trim().split(/\s+/)[0];
	switch (token) {
		case ThemeTypeSelector.VS:
			return ThemeTypeSelector.VS;
		case ThemeTypeSelector.VS_DARK:
			return ThemeTypeSelector.VS_DARK;
		case ThemeTypeSelector.HC_BLACK:
			return ThemeTypeSelector.HC_BLACK;
		case ThemeTypeSelector.HC_LIGHT:
			return ThemeTypeSelector.HC_LIGHT;
		default:
			return undefined;
	}
}

export function inferBaseThemeFromColorThemeName(themeName: unknown): ThemeTypeSelector | undefined {
	if (typeof themeName !== 'string') {
		return undefined;
	}
	const lower = themeName.trim().toLowerCase();
	if (!lower) {
		return undefined;
	}
	if (lower.includes('high contrast light') || lower.includes('hc light')) {
		return ThemeTypeSelector.HC_LIGHT;
	}
	if (lower.includes('high contrast') || lower.includes('hc black')) {
		return ThemeTypeSelector.HC_BLACK;
	}
	if (/\blight\b/.test(lower) || lower.includes('daylight') || lower.includes('latte') || lower.includes('dawn')) {
		return ThemeTypeSelector.VS;
	}
	if (/\bdark\b/.test(lower) || lower.includes('black') || lower.includes('night') || lower.includes('abyss') || lower.includes('monokai') || lower.includes('dracula')) {
		return ThemeTypeSelector.VS_DARK;
	}
	return undefined;
}

export function sanitizeVShoonStartWindowTheme(candidate: unknown, customTitleBar: boolean): IVShoonStartWindowTheme | undefined {
	if (!candidate || typeof candidate !== 'object') {
		return undefined;
	}
	const record = candidate as Partial<IVShoonStartWindowTheme>;
	const baseTheme = parseVShoonBaseTheme(record.baseTheme);
	const background = sanitizeVShoonCssColor(record.background);
	const foreground = sanitizeVShoonCssColor(record.foreground);
	if (!baseTheme || !background || !foreground) {
		return undefined;
	}
	const rawColors = record.colors && typeof record.colors === 'object' ? record.colors : undefined;
	const colors: Record<string, string> = {};
	if (rawColors) {
		for (const [key] of COLOR_TOKEN_TO_CSS_VAR) {
			const safe = sanitizeVShoonCssColor(rawColors[key]);
			if (safe) {
				colors[key] = safe;
			}
		}
	}
	return {
		baseTheme,
		background,
		foreground,
		customTitleBar,
		colors: Object.keys(colors).length > 0 ? colors as IVShoonStartWindowThemeColors : undefined
	};
}

/**
 * Converts a CSS color string to an opaque `#rrggbb` hex value for Electron BrowserWindow
 * options (`backgroundColor` and `titleBarOverlay`), falling back when transparent or invalid.
 */
export function toOpaqueHexColor(color: string | undefined, fallback: string): string {
	const safe = sanitizeVShoonCssColor(color);
	if (!safe || safe === 'transparent') {
		return fallback;
	}
	if (safe.startsWith('#')) {
		const hex = safe.slice(1);
		if (hex.length === 3) {
			return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
		}
		if (hex.length === 4) {
			if (hex[3] === '0') {
				return fallback;
			}
			return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`.toUpperCase();
		}
		if (hex.length === 6) {
			return `#${hex}`.toUpperCase();
		}
		if (hex.length === 8) {
			if (parseInt(hex.slice(6, 8), 16) === 0) {
				return fallback;
			}
			return `#${hex.slice(0, 6)}`.toUpperCase();
		}
		return fallback;
	}

	const match = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*(0|1|0?\.\d+))?\s*\)$/.exec(safe);
	if (!match) {
		return fallback;
	}
	const alpha = match[4] === undefined ? 1 : Number(match[4]);
	if (!Number.isFinite(alpha) || alpha <= 0) {
		return fallback;
	}
	const toHex = (value: string) => Math.max(0, Math.min(255, Number(value))).toString(16).padStart(2, '0');
	return `#${toHex(match[1])}${toHex(match[2])}${toHex(match[3])}`.toUpperCase();
}

function isLightBaseTheme(baseTheme: ThemeTypeSelector): boolean {
	return baseTheme === ThemeTypeSelector.VS || baseTheme === ThemeTypeSelector.HC_LIGHT;
}

function isColorConsistentWithBaseTheme(color: string, baseTheme: ThemeTypeSelector): boolean {
	const hex = toOpaqueHexColor(color, '');
	if (hex.length !== 7) {
		return false;
	}
	const r = parseInt(hex.slice(1, 3), 16);
	const g = parseInt(hex.slice(3, 5), 16);
	const b = parseInt(hex.slice(5, 7), 16);
	const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
	return isLightBaseTheme(baseTheme) ? luminance >= 0.45 : luminance <= 0.6;
}

export function resolveVShoonStartWindowTheme(input: IVShoonStartWindowThemeInput): IVShoonStartWindowTheme {
	if (input.liveTheme) {
		const live = sanitizeVShoonStartWindowTheme(input.liveTheme, input.customTitleBar);
		if (live) {
			return live;
		}
	}

	const splashBase = parseVShoonBaseTheme(input.splash?.baseTheme);
	const storedBase = parseVShoonBaseTheme(input.storedBaseTheme);
	const configuredBase = inferBaseThemeFromColorThemeName(input.configuredColorTheme);

	let baseTheme = splashBase ?? storedBase ?? configuredBase ?? ThemeTypeSelector.VS_DARK;
	if (input.autoDetectHighContrast && input.colorScheme.highContrast) {
		baseTheme = input.colorScheme.dark ? ThemeTypeSelector.HC_BLACK : ThemeTypeSelector.HC_LIGHT;
	} else if (input.autoDetectColorScheme) {
		baseTheme = input.colorScheme.dark ? ThemeTypeSelector.VS_DARK : ThemeTypeSelector.VS;
	}

	const storedTheme = sanitizeVShoonStartWindowTheme(input.storedTheme, input.customTitleBar);
	const splashBg = splashBase === baseTheme ? sanitizeVShoonCssColor(input.splash?.colorInfo.background) : undefined;
	if (storedTheme && storedTheme.baseTheme === baseTheme) {
		const splashMatchesStored = !splashBg || toOpaqueHexColor(splashBg, '') === toOpaqueHexColor(storedTheme.background, '');
		if (splashMatchesStored) {
			return storedTheme;
		}
	}

	const candidateBackground = splashBg ?? sanitizeVShoonCssColor(input.backgroundColor);
	const background = candidateBackground && isColorConsistentWithBaseTheme(candidateBackground, baseTheme)
		? candidateBackground
		: getDefaultStartWindowBackground(baseTheme);

	const foreground = splashBase === baseTheme && sanitizeVShoonCssColor(input.splash?.colorInfo.foreground)
		? sanitizeVShoonCssColor(input.splash?.colorInfo.foreground)!
		: getDefaultStartWindowForeground(baseTheme);

	const splashColors: Record<string, string> = {};
	if (splashBase === baseTheme && input.splash) {
		const titleBarBg = sanitizeVShoonCssColor(input.splash.colorInfo.titleBarBackground);
		if (titleBarBg) {
			splashColors.titleBarBackground = titleBarBg;
		}
		const titleBarBorder = sanitizeVShoonCssColor(input.splash.colorInfo.titleBarBorder);
		if (titleBarBorder) {
			splashColors.titleBarBorder = titleBarBorder;
		}
	}

	return {
		baseTheme,
		background,
		foreground,
		customTitleBar: input.customTitleBar,
		colors: Object.keys(splashColors).length > 0 ? splashColors as IVShoonStartWindowThemeColors : undefined
	};
}

export function buildVShoonStartWindowThemeCss(theme: IVShoonStartWindowTheme): string {
	const declarations: string[] = [];
	const background = sanitizeVShoonCssColor(theme.background);
	const foreground = sanitizeVShoonCssColor(theme.foreground);
	if (background) {
		declarations.push(`--vscode-editor-background: ${background};`);
	}
	if (foreground) {
		declarations.push(`--vscode-foreground: ${foreground};`);
	}
	if (theme.colors) {
		for (const [key, cssVar] of COLOR_TOKEN_TO_CSS_VAR) {
			const value = sanitizeVShoonCssColor(theme.colors[key]);
			if (value) {
				declarations.push(`${cssVar}: ${value};`);
			}
		}
	}
	return `:root, :root[data-vscode-theme] { ${declarations.join(' ')} }`;
}

export function listVShoonStartWindowThemeCssProperties(theme: IVShoonStartWindowTheme): Array<readonly [string, string]> {
	const entries: Array<readonly [string, string]> = [];
	const background = sanitizeVShoonCssColor(theme.background);
	const foreground = sanitizeVShoonCssColor(theme.foreground);
	if (background) {
		entries.push(['--vscode-editor-background', background]);
	}
	if (foreground) {
		entries.push(['--vscode-foreground', foreground]);
	}
	if (theme.colors) {
		for (const [key, cssVar] of COLOR_TOKEN_TO_CSS_VAR) {
			const value = sanitizeVShoonCssColor(theme.colors[key]);
			if (value) {
				entries.push([cssVar, value]);
			}
		}
	}
	return entries;
}

/** Returns true when two resolved start-window themes produce identical visuals. */
export function areVShoonStartWindowThemesEqual(
	a: IVShoonStartWindowTheme | undefined,
	b: IVShoonStartWindowTheme | undefined
): boolean {
	if (a === b) {
		return true;
	}
	if (!a || !b) {
		return false;
	}
	if (
		a.baseTheme !== b.baseTheme ||
		a.background !== b.background ||
		a.foreground !== b.foreground ||
		a.customTitleBar !== b.customTitleBar
	) {
		return false;
	}
	for (const [key] of COLOR_TOKEN_TO_CSS_VAR) {
		if (a.colors?.[key] !== b.colors?.[key]) {
			return false;
		}
	}
	return true;
}
