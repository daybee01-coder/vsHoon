/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Plugin } from 'esbuild';
import { run } from '../esbuild-webview-common.mts';

const srcDir = path.join(import.meta.dirname, 'webview');

/** Preserve license files for third-party code included in the browser bundle. */
const licenseNotices: Plugin = {
	name: 'vsmm-license-notices',
	setup(build) {
		build.initialOptions.metafile = true;
		build.onEnd(async result => {
			if (!result.metafile) {
				return;
			}
			const directories = new Set<string>();
			const workingDir = build.initialOptions.absWorkingDir ?? process.cwd();
			for (const input of Object.keys(result.metafile.inputs)) {
				const fullPath = path.resolve(workingDir, input).split(path.sep).join('/');
				const root = fullPath.lastIndexOf('/node_modules/');
				if (root !== -1) {
					const pkg = /^(?:@[^/]+\/)?[^/]+/.exec(fullPath.slice(root + '/node_modules/'.length))?.[0];
					if (pkg) {
						directories.add(fullPath.slice(0, root) + '/node_modules/' + pkg);
					}
				}
			}
			const notices = await Promise.all([...directories].sort().map(async directory => {
				const manifest = JSON.parse(await readFile(path.join(directory, 'package.json'), 'utf8'));
				const files = (await readdir(directory)).filter(file => /^(?:licen[sc]e|notice|copying)(?:\.|$)/i.test(file));
				const licenses = await Promise.all(files.map(file => readFile(path.join(directory, file), 'utf8')));
				const source = manifest.name.startsWith('@blocknote/') && manifest.gitHead
					? '\nSource: https://github.com/TypeCellOS/BlockNote/tree/' + manifest.gitHead
					: '';
				return manifest.name + ' ' + manifest.version + ' (' + (manifest.license ?? 'see package') + ')' + source + '\n' + licenses.join('\n');
			}));
			await writeFile(path.join(build.initialOptions.outdir!, 'third-party-notices.txt'), notices.join('\n\n'));
		});
	}
};

await run({
	srcDir,
	outdir: path.join(import.meta.dirname, 'media'),
	entryPoints: {
		editor: path.join(srcDir, 'editor.tsx'),
		tree: path.join(srcDir, 'tree.ts'),
		converter: path.join(srcDir, 'converter.ts')
	},
	additionalOptions: { conditions: ['style', 'module'], plugins: [licenseNotices], legalComments: 'eof' }
}, process.argv);
