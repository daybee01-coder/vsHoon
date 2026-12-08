/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

/**
 * Compiles the Windows Korean/English IME N-API addon (`native/vshoon-win-ime`) and stages the
 * resulting `.node` binary under `src/vs/vshoon/electron-main/vshoon_win_ime.node`.
 *
 * The addon uses pure Node-API v6 (`<node_api.h>`) with `imm32.lib` and `user32.lib`, so a single
 * build is ABI-compatible across both Node.js and Electron without spawning external shell tools.
 */

import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, statSync, utimesSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fail, repoRoot } from './core-paths.mjs';

const force = process.argv.includes('--force');

if (process.platform !== 'win32') {
	console.log('[vshoon] win-ime: skipping native Windows IME addon on non-Windows platform');
	process.exit(0);
}

const addonDir = join(repoRoot, 'native', 'vshoon-win-ime');
const inputs = [
	join(addonDir, 'binding.gyp'),
	join(addonDir, 'package.json'),
	join(addonDir, 'src', 'vshoon_ime.cc'),
];
const builtBinary = join(addonDir, 'build', 'Release', 'vshoon_win_ime.node');
const stagedBinary = join(repoRoot, 'src', 'vs', 'vshoon', 'electron-main', 'vshoon_win_ime.node');

for (const input of inputs) {
	if (!existsSync(input)) {
		fail(`win-ime source missing: ${input}`);
	}
}

const newestInputMtime = Math.max(...inputs.map(file => statSync(file).mtimeMs));
const stagedStat = existsSync(stagedBinary) ? statSync(stagedBinary) : undefined;
if (!force && stagedStat && stagedStat.size > 0 && stagedStat.mtimeMs >= newestInputMtime) {
	console.log('[vshoon] win-ime: up to date');
	process.exit(0);
}

const builtStat = existsSync(builtBinary) ? statSync(builtBinary) : undefined;
if (force || !builtStat || builtStat.size === 0 || builtStat.mtimeMs < newestInputMtime) {
	runNodeGypRebuild();
}

if (!existsSync(builtBinary)) {
	fail(`win-ime build did not produce ${builtBinary}`);
}

const finalBuiltStat = statSync(builtBinary);
mkdirSync(dirname(stagedBinary), { recursive: true });
copyFileSync(builtBinary, stagedBinary);
utimesSync(stagedBinary, finalBuiltStat.atime, finalBuiltStat.mtime);
console.log(`[vshoon] win-ime: staged ${stagedBinary} (${finalBuiltStat.size} bytes)`);

function runNodeGypRebuild() {
	const bundledNodeGyp = join(dirname(process.execPath), 'node_modules', 'npm', 'node_modules', 'node-gyp', 'bin', 'node-gyp.js');
	const command = existsSync(bundledNodeGyp)
		? { file: process.execPath, args: [bundledNodeGyp, 'rebuild'], shell: false }
		: { file: 'npx', args: ['node-gyp', 'rebuild'], shell: true };

	console.log('[vshoon] win-ime: building native Windows IME N-API addon...');
	const result = spawnSync(command.file, command.args, {
		cwd: addonDir,
		stdio: 'inherit',
		shell: command.shell
	});
	if (result.error) {
		fail(`win-ime build failed to launch node-gyp: ${result.error.message}`);
	}
	if (result.status !== 0) {
		fail(`win-ime build exited with code ${result.status}`);
	}
}
