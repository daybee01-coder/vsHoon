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

const outdir = resolve(htoolsRoot, 'agent', 'dist');
mkdirSync(outdir, { recursive: true });

// Stub optional native addons (.node, cpu-features, pg-native) so ssh2, pg, mysql2, and oracledb
// run 100% pure-JS on Windows, macOS, and Linux from a single self-contained file.
const optionalNativeStubPlugin = {
	name: 'stub-optional-native',
	setup(build) {
		build.onResolve({ filter: /^(?:pg-native|cpu-features|@azure\/.*|oci-.*)$/ }, args => ({
			path: args.path,
			namespace: 'optional-stub'
		}));
		build.onResolve({ filter: /\.node$/ }, args => ({
			path: args.path,
			namespace: 'optional-stub'
		}));
		build.onLoad({ filter: /.*/, namespace: 'optional-stub' }, args => ({
			contents: `throw Object.assign(new Error("Optional native module not bundled: ${args.path}"), { code: "MODULE_NOT_FOUND" });`,
			loader: 'js'
		}));
	}
};

await esbuild.build({
	entryPoints: [resolve(htoolsRoot, 'agent', 'wsl-bridge.mjs')],
	outfile: resolve(outdir, 'htools-agent.cjs'),
	bundle: true,
	format: 'cjs',
	platform: 'node',
	target: ['node20'],
	minify: true,
	plugins: [optionalNativeStubPlugin]
});

console.log(`[htools] built single-file local agent -> ${resolve(outdir, 'htools-agent.cjs')}`);
