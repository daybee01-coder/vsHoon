import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const htoolsRoot = resolve(__dirname, '..');
const repoRoot = resolve(htoolsRoot, '..');
const coreExtModules = resolve(repoRoot, '.core', 'extensions', 'node_modules');

const require = createRequire(import.meta.url);
const esbuild = require(resolve(coreExtModules, 'esbuild'));

const outdir = resolve(htoolsRoot, 'public', 'vendor', 'blocknote');
mkdirSync(outdir, { recursive: true });

await esbuild.build({
	entryPoints: {
		'vsmm-blocknote': resolve(htoolsRoot, 'client', 'vsmm-blocknote.tsx')
	},
	outdir,
	bundle: true,
	format: 'iife',
	platform: 'browser',
	target: ['es2022'],
	minify: true,
	jsx: 'automatic',
	nodePaths: [coreExtModules],
	conditions: ['style', 'module', 'browser'],
	define: {
		'process.env.NODE_ENV': '"production"'
	},
	loader: {
		'.woff': 'dataurl',
		'.woff2': 'dataurl',
		'.ttf': 'dataurl',
		'.svg': 'dataurl'
	}
});

console.log(`[htools] built BlockNote WYSIWYG bundle -> ${outdir}`);
