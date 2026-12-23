/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { homedir } from 'node:os';
import { basename, dirname, join, posix as posixPath, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const HIDDEN_DISTROS = new Set(['docker-desktop', 'docker-desktop-data']);

const PYTHON_PTY_SHIM = [
	'import base64,fcntl,json,os,pty,select,signal,struct,sys,termios',
	'shell=os.environ.get("SHELL") or "/bin/bash"',
	'if not os.path.exists(shell): shell="/bin/sh"',
	'pid,fd=pty.fork()',
	'if pid==0:',
	' os.environ["TERM"]="xterm-256color"',
	' os.environ.setdefault("COLORTERM","truecolor")',
	' os.execv(shell,[shell,"-l"])',
	'def set_size(cols,rows):',
	' try: fcntl.ioctl(fd,termios.TIOCSWINSZ,struct.pack("HHHH",max(4,int(rows)),max(10,int(cols)),0,0))',
	' except Exception: pass',
	'set_size(100,30)',
	'in_fd=sys.stdin.fileno()',
	'out_fd=sys.stdout.fileno()',
	'buf=b""',
	'while True:',
	' rlist,_,_=select.select([fd,in_fd],[],[],0.5)',
	' if fd in rlist:',
	'  try: data=os.read(fd,8192)',
	'  except OSError: break',
	'  if not data: break',
	'  os.write(out_fd,data)',
	' if in_fd in rlist:',
	'  chunk=os.read(in_fd,8192)',
	'  if not chunk: break',
	'  buf+=chunk',
	'  while b"\\n" in buf:',
	'   line,buf=buf.split(b"\\n",1)',
	'   try:',
	'    msg=json.loads(line.decode("utf-8"))',
	'    if msg.get("t")=="i": os.write(fd,base64.b64decode(msg.get("d","")))',
	'    elif msg.get("t")=="r": set_size(msg.get("c",100),msg.get("r",30))',
	'   except Exception: pass',
	'try: os.kill(pid,signal.SIGHUP)',
	'except Exception: pass'
].join('\n');

export interface LocalBridgeInfo {
	readonly url: string;
	readonly token: string;
}

function decodeWslOutput(buf: Buffer): string {
	if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
		return buf.subarray(2).toString('utf16le');
	}
	let nullCount = 0;
	for (let i = 1; i < buf.length; i += 2) {
		if (buf[i] === 0x00) {
			nullCount++;
		}
	}
	if (buf.length > 4 && nullCount > buf.length / 4) {
		return buf.toString('utf16le');
	}
	return buf.toString('utf8');
}

async function listLocalTargets() {
	if (process.platform === 'win32') {
		let distros: string[] = [];
		try {
			const { stdout } = await execFileAsync(
				'reg.exe',
				['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s', '/v', 'DistributionName'],
				{ windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 }
			);
			const text = (stdout as unknown as Buffer).toString('utf8').replace(/\0/g, '');
			distros = [...new Set(
				text.split(/\r?\n/)
					.map(line => /DistributionName\s+REG_SZ\s+(.+)$/i.exec(line)?.[1]?.trim())
					.filter((name): name is string => Boolean(name) && !HIDDEN_DISTROS.has(name!))
			)].sort((a, b) => a.localeCompare(b));
		} catch {
			// Fallback to wsl.exe -l -q
		}
		if (!distros.length) {
			try {
				const { stdout } = await execFileAsync('wsl.exe', ['-l', '-q'], {
					windowsHide: true,
					encoding: 'buffer',
					maxBuffer: 1024 * 1024
				});
				distros = decodeWslOutput(stdout as unknown as Buffer)
					.split(/\r?\n/)
					.map(line => line.replace(/\0/g, '').trim())
					.filter(line => line.length > 0 && !HIDDEN_DISTROS.has(line));
			} catch {
				distros = [];
			}
		}
		return {
			platform: process.platform,
			targets: distros.map(name => ({ id: name, name: `WSL: ${name}`, distro: name, kind: 'wsl' as const }))
		};
	}

	const shellName = (process.env.SHELL || '/bin/bash').split('/').pop() || 'sh';
	return {
		platform: process.platform,
		targets: [{ id: 'local', name: `Local (${shellName})`, distro: null, kind: 'local' as const }]
	};
}

function listHostDrives(): string[] {
	if (process.platform !== 'win32') {
		return ['/'];
	}
	const drives: string[] = [];
	for (let code = 65; code <= 90; code++) {
		const drive = `${String.fromCharCode(code)}:\\`;
		try {
			if (existsSync(drive)) {
				drives.push(drive);
			}
		} catch { /* ignore inaccessible drive */ }
	}
	return drives.length ? drives : ['C:\\'];
}

function resolveHostLocalPath(rawPath: string | null | undefined): string {
	const input = typeof rawPath === 'string' ? rawPath.trim() : '';
	if (!input || input === '.' || input === '~') {
		if (process.platform === 'win32') {
			return existsSync('D:\\') ? 'D:\\' : (homedir() || 'C:\\');
		}
		return homedir() || '/';
	}
	if (process.platform === 'win32' && /^[a-zA-Z]:$/.test(input)) {
		return `${input.toUpperCase()}\\`;
	}
	return resolve(input);
}

function parentHostLocalPath(targetPath: string): string | null {
	const resolved = resolveHostLocalPath(targetPath);
	const parent = dirname(resolved);
	if (!parent || parent === resolved) {
		return null;
	}
	return parent;
}

async function openHostExplorer(targetPath: string, select = false): Promise<string> {
	const resolved = resolveHostLocalPath(targetPath);
	const st = await stat(resolved).catch(() => null);
	if (!st) {
		throw new Error(`경로를 찾을 수 없습니다: ${resolved}`);
	}
	const revealFile = !st.isDirectory() || select;
	if (process.platform === 'win32') {
		const explorerExe = join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
		const args = revealFile ? [`/select,"${resolved}"`] : [`"${resolved}"`];
		const child = spawn(explorerExe, args, {
			detached: true,
			stdio: 'ignore',
			windowsHide: false,
			windowsVerbatimArguments: true
		});
		child.on('error', () => undefined);
		child.unref();
		return resolved;
	}
	if (process.platform === 'darwin') {
		const args = revealFile ? ['-R', resolved] : [resolved];
		const child = spawn('open', args, { detached: true, stdio: 'ignore' });
		child.on('error', () => undefined);
		child.unref();
		return resolved;
	}
	const dirToOpen = st.isDirectory() ? resolved : dirname(resolved);
	const child = spawn('xdg-open', [dirToOpen], { detached: true, stdio: 'ignore' });
	child.on('error', () => undefined);
	child.unref();
	return dirToOpen;
}

function sanitizeDistroName(name: string): string {
	if (!name || /[\\/\0\r\n]/.test(name)) {
		throw new Error('유효하지 않은 WSL 배포판 이름입니다.');
	}
	return name;
}

function encodeWsTextFrame(text: string): Buffer {
	const payload = Buffer.from(text, 'utf8');
	const len = payload.length;
	let header: Buffer;
	if (len < 126) {
		header = Buffer.from([0x81, len]);
	} else if (len < 65536) {
		header = Buffer.alloc(4);
		header[0] = 0x81;
		header[1] = 126;
		header.writeUInt16BE(len, 2);
	} else {
		header = Buffer.alloc(10);
		header[0] = 0x81;
		header[1] = 127;
		header.writeBigUInt64BE(BigInt(len), 2);
	}
	return Buffer.concat([header, payload]);
}

function encodeWsControlFrame(opcode: number, payload: Buffer = Buffer.alloc(0)): Buffer {
	const len = Math.min(125, payload.length);
	const header = Buffer.from([0x80 | opcode, len]);
	return len ? Buffer.concat([header, payload.subarray(0, len)]) : header;
}

function safeTokenEqual(a: string, b: string): boolean {
	const ab = Buffer.from(a);
	const bb = Buffer.from(b);
	return ab.length === bb.length && timingSafeEqual(ab, bb);
}

async function readBodyBuffer(req: IncomingMessage, maxBytes = 50 * 1024 * 1024): Promise<Buffer> {
	const chunks: Buffer[] = [];
	let total = 0;
	for await (const chunk of req) {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		total += buf.length;
		if (total > maxBytes) {
			throw new Error('요청 본문이 허용 크기를 초과했습니다.');
		}
		chunks.push(buf);
	}
	return Buffer.concat(chunks);
}

interface LivePtyClient {
	sendJson(obj: unknown): void;
	close(): void;
}

interface LivePtyEntry {
	terminalId: string;
	target: string;
	client: LivePtyClient | undefined;
	closed: boolean;
	status: string;
	statusMessage: string;
	scrollback: string[];
	scrollbackBytes: number;
	idleTimer: ReturnType<typeof setTimeout> | undefined;
	hasAttachedOnce: boolean;
	writeInput(data: string): void;
	resize(cols: number, rows: number): void;
	attachClient(client: LivePtyClient): void;
	detachClient(client: LivePtyClient): void;
	cleanup(): void;
}

const MAX_PTY_SCROLLBACK_BYTES = 256 * 1024;
const DETACHED_PTY_TTL_MS = 30 * 60 * 1000;

/**
 * In-process localhost-only (127.0.0.1) WSL Bridge owned by vshoon-htools.
 * Uses a fresh 256-bit per-session token delivered strictly to the Htools iframe via postMessage.
 */
export class LocalWslBridgeServer {
	private server: Server | undefined;
	private info: LocalBridgeInfo | undefined;
	private readonly token = randomBytes(24).toString('hex');
	private readonly livePtys = new Map<string, LivePtyEntry>();
	private readonly wslHomeCache = new Map<string, string>();
	private readonly wslRootCache = new Map<string, string>();

	async ensureStarted(): Promise<LocalBridgeInfo> {
		if (this.info) {
			return this.info;
		}
		const host = '127.0.0.1';
		const server = createServer((req, res) => {
			void this.handleHttp(req, res, host);
		});
		server.on('upgrade', (req, socket, head) => {
			this.handleUpgrade(req, socket as Socket, head, host);
		});

		await new Promise<void>((resolveStart, rejectStart) => {
			server.once('error', rejectStart);
			server.listen(0, host, () => {
				server.off('error', rejectStart);
				resolveStart();
			});
		});

		const addr = server.address() as AddressInfo;
		this.server = server;
		this.info = { url: `http://${host}:${addr.port}`, token: this.token };
		return this.info;
	}

	dispose(): void {
		for (const p of [...this.livePtys.values()]) {
			try { p.cleanup(); } catch { /* ignore */ }
		}
		this.livePtys.clear();
		this.server?.close();
		this.server = undefined;
		this.info = undefined;
	}

	private verifyToken(req: IncomingMessage, urlObj: URL): boolean {
		const header = req.headers['x-htools-agent-token'];
		const provided = typeof header === 'string' && header.trim()
			? header.trim()
			: (urlObj.searchParams.get('token') || '').trim();
		return safeTokenEqual(provided, this.token);
	}

	private async resolveWslUncRoot(distro: string): Promise<string> {
		const clean = sanitizeDistroName(distro);
		const cached = this.wslRootCache.get(clean);
		if (cached) {
			return cached;
		}
		for (const prefix of [`\\\\wsl.localhost\\${clean}`, `\\\\wsl$\\${clean}`]) {
			if (existsSync(prefix)) {
				this.wslRootCache.set(clean, prefix);
				return prefix;
			}
		}
		await execFileAsync('wsl.exe', ['-d', clean, '--', 'true'], { windowsHide: true }).catch(() => undefined);
		for (const prefix of [`\\\\wsl.localhost\\${clean}`, `\\\\wsl$\\${clean}`]) {
			if (existsSync(prefix)) {
				this.wslRootCache.set(clean, prefix);
				return prefix;
			}
		}
		throw new Error(`WSL 파일시스템(${clean})에 접근할 수 없습니다.`);
	}

	private async resolveTargetHome(target: string): Promise<string> {
		if (process.platform === 'win32') {
			const clean = sanitizeDistroName(target);
			const cached = this.wslHomeCache.get(clean);
			if (cached) {
				return cached;
			}
			try {
				const { stdout } = await execFileAsync('wsl.exe', ['-d', clean, '--', 'sh', '-lc', 'printf %s "$HOME"'], {
					windowsHide: true,
					encoding: 'buffer'
				});
				const home = decodeWslOutput(stdout as unknown as Buffer).replace(/\0/g, '').trim() || '/';
				this.wslHomeCache.set(clean, home);
				return home;
			} catch {
				return '/';
			}
		}
		return homedir() || '/';
	}

	private async resolveFsPath(target: string, rawPath: string | null | undefined): Promise<{ posix: string; fsPath: string }> {
		let posixTarget = typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : '.';
		if (posixTarget === '.' || posixTarget === '~') {
			posixTarget = await this.resolveTargetHome(target);
		}
		const normalized = posixPath.normalize(posixTarget.startsWith('/') ? posixTarget : `/${posixTarget}`);
		if (process.platform === 'win32') {
			const root = await this.resolveWslUncRoot(target);
			const rel = normalized.replace(/^\/+/, '').replace(/\//g, '\\');
			return { posix: normalized, fsPath: rel ? `${root}\\${rel}` : `${root}\\` };
		}
		const abs = resolve(normalized);
		const real = await realpath(abs).catch(() => abs);
		return { posix: real, fsPath: real };
	}

	private async handleHttp(req: IncomingMessage, res: import('node:http').ServerResponse, host: string): Promise<void> {
		const origin = req.headers.origin;
		if (origin) {
			res.setHeader('Access-Control-Allow-Origin', origin);
			res.setHeader('Vary', 'Origin');
		} else {
			res.setHeader('Access-Control-Allow-Origin', '*');
		}
		res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
		res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Htools-Agent-Token');
		res.setHeader('Access-Control-Allow-Private-Network', 'true');

		if (req.method === 'OPTIONS') {
			res.writeHead(204);
			res.end();
			return;
		}

		const sendJson = (status: number, payload: unknown) => {
			res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
			res.end(JSON.stringify(payload));
		};

		const urlObj = new URL(req.url || '/', `http://${host}`);
		const pathname = urlObj.pathname;

		try {
			if (req.method === 'GET' && pathname === '/health') {
				sendJson(200, { ok: true, service: 'vshoon-local-wsl-bridge', platform: process.platform, requiresToken: true });
				return;
			}
			if (!this.verifyToken(req, urlObj)) {
				sendJson(401, { error: '유효한 로컬 브리지 토큰이 필요합니다.' });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/wsl/distros') {
				sendJson(200, await listLocalTargets());
				return;
			}

			if (req.method === 'GET' && pathname === '/api/fs/list') {
				const target = urlObj.searchParams.get('target') || 'local';
				const { posix, fsPath } = await this.resolveFsPath(target, urlObj.searchParams.get('path'));
				const dirents = await readdir(fsPath, { withFileTypes: true });
				const entries = await Promise.all(dirents.map(async d => {
					const childFs = join(fsPath, d.name);
					const childPosix = posix === '/' ? `/${d.name}` : `${posix}/${d.name}`;
					let size = 0;
					let mtime = 0;
					let mode = d.isDirectory() ? '755' : '644';
					let isDirectory = d.isDirectory();
					try {
						const st = await stat(childFs);
						size = st.size;
						mtime = Math.round(st.mtimeMs);
						mode = (st.mode & 0o777).toString(8).padStart(3, '0');
						isDirectory = st.isDirectory();
					} catch { /* ignore */ }
					return { name: d.name, path: childPosix, isDirectory, size, mtime, mode };
				}));
				entries.sort((a, b) => a.isDirectory !== b.isDirectory
					? (a.isDirectory ? -1 : 1)
					: a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }));
				sendJson(200, { path: posix, entries });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/mkdir') {
				const body = JSON.parse((await readBodyBuffer(req, 1024 * 1024)).toString('utf8') || '{}');
				const { fsPath } = await this.resolveFsPath(body.target || 'local', body.path);
				await mkdir(fsPath);
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/rename') {
				const body = JSON.parse((await readBodyBuffer(req, 1024 * 1024)).toString('utf8') || '{}');
				const from = await this.resolveFsPath(body.target || 'local', body.oldPath);
				const to = await this.resolveFsPath(body.target || 'local', body.newPath);
				await rename(from.fsPath, to.fsPath);
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/delete') {
				const body = JSON.parse((await readBodyBuffer(req, 1024 * 1024)).toString('utf8') || '{}');
				const { fsPath } = await this.resolveFsPath(body.target || 'local', body.path);
				const info = await lstat(fsPath);
				if (info.isDirectory()) {
					await rm(fsPath, { recursive: true, force: true });
				} else {
					await unlink(fsPath);
				}
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/fs/read-text') {
				const target = urlObj.searchParams.get('target') || 'local';
				const { fsPath } = await this.resolveFsPath(target, urlObj.searchParams.get('path'));
				const buf = await readFile(fsPath);
				if (buf.length > 5 * 1024 * 1024) {
					sendJson(400, { error: '5MB를 초과하는 파일은 편집기로 열 수 없습니다.' });
					return;
				}
				sendJson(200, { content: buf.toString('utf8') });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/write-text') {
				const body = JSON.parse((await readBodyBuffer(req, 5 * 1024 * 1024)).toString('utf8') || '{}');
				const { fsPath } = await this.resolveFsPath(body.target || 'local', body.path);
				await writeFile(fsPath, typeof body.content === 'string' ? body.content : '', 'utf8');
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/fs/download') {
				const target = urlObj.searchParams.get('target') || 'local';
				const { posix, fsPath } = await this.resolveFsPath(target, urlObj.searchParams.get('path'));
				const data = await readFile(fsPath);
				const fileName = posixPath.basename(posix) || 'download';
				res.writeHead(200, {
					'Content-Type': 'application/octet-stream',
					'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
					'Content-Length': String(data.length)
				});
				res.end(data);
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/upload') {
				const target = urlObj.searchParams.get('target') || 'local';
				const { fsPath } = await this.resolveFsPath(target, urlObj.searchParams.get('path'));
				const data = await readBodyBuffer(req, 50 * 1024 * 1024);
				await writeFile(fsPath, data);
				sendJson(200, { ok: true, size: data.length });
				return;
			}

			// Host OS local PC file explorer API
			if (req.method === 'GET' && pathname === '/api/local-fs/list') {
				const resolvedPath = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const dirents = await readdir(resolvedPath, { withFileTypes: true });
				const entries = await Promise.all(dirents.map(async d => {
					const childPath = join(resolvedPath, d.name);
					let size = 0;
					let mtime = 0;
					let isDirectory = d.isDirectory();
					try {
						const st = await stat(childPath);
						size = st.size;
						mtime = Math.round(st.mtimeMs);
						isDirectory = st.isDirectory();
					} catch { /* ignore */ }
					return { name: d.name, path: childPath, isDirectory, size, mtime };
				}));
				entries.sort((a, b) => a.isDirectory !== b.isDirectory
					? (a.isDirectory ? -1 : 1)
					: a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' }));
				sendJson(200, {
					path: resolvedPath,
					parentPath: parentHostLocalPath(resolvedPath),
					platform: process.platform,
					sep,
					drives: listHostDrives(),
					entries
				});
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/mkdir') {
				const body = JSON.parse((await readBodyBuffer(req, 1024 * 1024)).toString('utf8') || '{}') as { path?: string };
				await mkdir(resolveHostLocalPath(body.path));
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/rename') {
				const body = JSON.parse((await readBodyBuffer(req, 1024 * 1024)).toString('utf8') || '{}') as { oldPath?: string; newPath?: string };
				await rename(resolveHostLocalPath(body.oldPath), resolveHostLocalPath(body.newPath));
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/delete') {
				const body = JSON.parse((await readBodyBuffer(req, 1024 * 1024)).toString('utf8') || '{}') as { path?: string };
				const targetPath = resolveHostLocalPath(body.path);
				const info = await lstat(targetPath);
				if (info.isDirectory()) {
					await rm(targetPath, { recursive: true, force: true });
				} else {
					await unlink(targetPath);
				}
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/local-fs/read-text') {
				const filePath = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const buf = await readFile(filePath);
				if (buf.length > 5 * 1024 * 1024) {
					sendJson(400, { error: '5MB를 초과하는 파일은 편집기로 열 수 없습니다.' });
					return;
				}
				sendJson(200, { content: buf.toString('utf8') });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/write-text') {
				const body = JSON.parse((await readBodyBuffer(req, 5 * 1024 * 1024)).toString('utf8') || '{}') as { path?: string; content?: string };
				await writeFile(resolveHostLocalPath(body.path), typeof body.content === 'string' ? body.content : '', 'utf8');
				sendJson(200, { ok: true });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/local-fs/download') {
				const filePath = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const data = await readFile(filePath);
				const fileName = basename(filePath) || 'download';
				res.writeHead(200, {
					'Content-Type': 'application/octet-stream',
					'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
					'Content-Length': String(data.length)
				});
				res.end(data);
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/upload') {
				const filePath = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const data = await readBodyBuffer(req, 50 * 1024 * 1024);
				await writeFile(filePath, data);
				sendJson(200, { ok: true, size: data.length });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/open-explorer') {
				const body = JSON.parse((await readBodyBuffer(req, 64 * 1024)).toString('utf8') || '{}') as { path?: string };
				const openedPath = await openHostExplorer(body.path || '.', Boolean((body as { select?: boolean }).select));
				sendJson(200, { ok: true, path: openedPath });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/transfer-to-wsl') {
				const body = JSON.parse((await readBodyBuffer(req, 256 * 1024)).toString('utf8') || '{}') as { target?: string; localPath?: string; remoteDir?: string; newName?: string };
				const srcLocal = resolveHostLocalPath(body.localPath);
				const name = body.newName || basename(srcLocal);
				const dstPosix = body.remoteDir === '/' ? `/${name}` : `${(body.remoteDir || '/').replace(/\/+$/, '')}/${name}`;
				const dst = await this.resolveFsPath(body.target || 'local', dstPosix);
				await cp(srcLocal, dst.fsPath, { recursive: true, force: true });
				sendJson(200, { ok: true, remotePath: dst.posix });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/local-fs/transfer-from-wsl') {
				const body = JSON.parse((await readBodyBuffer(req, 256 * 1024)).toString('utf8') || '{}') as { target?: string; remotePath?: string; localDir?: string; newName?: string };
				const src = await this.resolveFsPath(body.target || 'local', body.remotePath);
				const name = body.newName || posixPath.basename(src.posix);
				const dstLocal = join(resolveHostLocalPath(body.localDir), name);
				await cp(src.fsPath, dstLocal, { recursive: true, force: true });
				sendJson(200, { ok: true, localPath: dstLocal });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/wsl/close') {
				const raw = (await readBodyBuffer(req, 64 * 1024)).toString('utf8');
				const body = raw ? JSON.parse(raw) as { terminalId?: string } : {};
				const tid = body.terminalId || urlObj.searchParams.get('terminalId') || '';
				if (tid && this.livePtys.has(tid)) {
					this.livePtys.get(tid)?.cleanup();
					sendJson(200, { ok: true, closed: true });
				} else if (!tid) {
					for (const p of [...this.livePtys.values()]) {
						p.cleanup();
					}
					this.livePtys.clear();
					sendJson(200, { ok: true, closedAll: true });
				} else {
					sendJson(200, { ok: true, closed: false });
				}
				return;
			}

			sendJson(404, { error: '알 수 없는 로컬 브리지 경로입니다.' });
		} catch (err) {
			sendJson(400, { error: err instanceof Error ? err.message : String(err) });
		}
	}

	private createPersistentPty(terminalId: string, target: string): LivePtyEntry {
		const child = process.platform === 'win32'
			? spawn('wsl.exe', ['-d', sanitizeDistroName(target), '--', 'python3', '-u', '-c', PYTHON_PTY_SHIM], {
				windowsHide: true,
				stdio: ['pipe', 'pipe', 'pipe']
			})
			: spawn('python3', ['-u', '-c', PYTHON_PTY_SHIM], {
				stdio: ['pipe', 'pipe', 'pipe'],
				env: { ...process.env, TERM: 'xterm-256color' }
			});

		const entry: LivePtyEntry = {
			terminalId,
			target,
			client: undefined,
			closed: false,
			status: 'connected',
			statusMessage: `${target === 'local' ? 'Local Shell' : `WSL: ${target}`} 연결됨`,
			scrollback: [],
			scrollbackBytes: 0,
			idleTimer: undefined,
			hasAttachedOnce: false,
			writeInput: data => {
				if (entry.closed || !child.stdin?.writable) {
					return;
				}
				child.stdin.write(`${JSON.stringify({ t: 'i', d: Buffer.from(data, 'utf8').toString('base64') })}\n`);
			},
			resize: (cols, rows) => {
				if (entry.closed || !child.stdin?.writable) {
					return;
				}
				child.stdin.write(`${JSON.stringify({ t: 'r', c: Number(cols) || 100, r: Number(rows) || 30 })}\n`);
			},
			attachClient: client => {
				if (entry.idleTimer) {
					clearTimeout(entry.idleTimer);
					entry.idleTimer = undefined;
				}
				const prev = entry.client;
				entry.client = client;
				if (prev && prev !== client) {
					try { prev.close(); } catch { /* ignore */ }
				}
				const reattached = entry.hasAttachedOnce;
				entry.hasAttachedOnce = true;
				client.sendJson({ type: 'status', state: entry.status, message: entry.statusMessage, terminalId, reattached });
				if (entry.scrollback.length) {
					client.sendJson({ type: 'output', data: entry.scrollback.join('') });
				}
			},
			detachClient: client => {
				if (entry.client !== client) {
					return;
				}
				entry.client = undefined;
				if (entry.closed) {
					return;
				}
				if (entry.idleTimer) {
					clearTimeout(entry.idleTimer);
				}
				entry.idleTimer = setTimeout(() => entry.cleanup(), DETACHED_PTY_TTL_MS);
				entry.idleTimer.unref?.();
			},
			cleanup: () => {
				if (entry.closed) {
					return;
				}
				entry.closed = true;
				if (entry.idleTimer) {
					clearTimeout(entry.idleTimer);
					entry.idleTimer = undefined;
				}
				this.livePtys.delete(terminalId);
				try { child.stdin?.end(); } catch { /* ignore */ }
				try { child.kill(); } catch { /* ignore */ }
				const cur = entry.client;
				entry.client = undefined;
				if (cur) {
					try { cur.close(); } catch { /* ignore */ }
				}
			}
		};

		const pushOutput = (chunkStr: string) => {
			if (!chunkStr) {
				return;
			}
			entry.scrollback.push(chunkStr);
			entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
			while (entry.scrollbackBytes > MAX_PTY_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
				const dropped = entry.scrollback.shift();
				if (dropped) {
					entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
				}
			}
			entry.client?.sendJson({ type: 'output', data: chunkStr });
		};

		child.stdout?.on('data', chunk => pushOutput(chunk.toString('utf8')));
		child.stderr?.on('data', chunk => pushOutput(chunk.toString('utf8')));
		child.on('error', err => {
			entry.status = 'error';
			entry.statusMessage = `WSL 실행 오류: ${err.message}`;
			entry.client?.sendJson({ type: 'status', state: 'error', message: entry.statusMessage, terminalId });
			entry.cleanup();
		});
		child.on('close', () => {
			entry.status = 'disconnected';
			entry.statusMessage = 'WSL 셸이 종료되었습니다.';
			entry.client?.sendJson({ type: 'status', state: 'disconnected', message: entry.statusMessage, terminalId });
			entry.cleanup();
		});

		return entry;
	}

	private handleUpgrade(req: IncomingMessage, socket: Socket, head: Buffer, host: string): void {
		const urlObj = new URL(req.url || '/', `http://${host}`);
		if (urlObj.pathname !== '/ws/wsl' || !this.verifyToken(req, urlObj)) {
			socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
			socket.destroy();
			return;
		}
		const wsKey = req.headers['sec-websocket-key'];
		if (!wsKey || typeof wsKey !== 'string') {
			socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
			socket.destroy();
			return;
		}
		const accept = createHash('sha1').update(`${wsKey}${WS_GUID}`).digest('base64');
		socket.write([
			'HTTP/1.1 101 Switching Protocols',
			'Upgrade: websocket',
			'Connection: Upgrade',
			`Sec-WebSocket-Accept: ${accept}`,
			'\r\n'
		].join('\r\n'));

		const target = urlObj.searchParams.get('target') || 'local';
		const rawTid = (urlObj.searchParams.get('terminalId') || '').trim().slice(0, 128);
		const terminalId = rawTid || `wsl-${randomBytes(8).toString('hex')}`;
		const forceReconnect = urlObj.searchParams.get('reconnect') === '1';

		if (forceReconnect && this.livePtys.has(terminalId)) {
			this.livePtys.get(terminalId)?.cleanup();
		}

		let buffer = head.length ? Buffer.from(head) : Buffer.alloc(0);
		let closed = false;
		let ptyEntry: LivePtyEntry | undefined;

		const wsClient: LivePtyClient = {
			sendJson: (obj: unknown) => {
				if (closed || socket.destroyed) {
					return;
				}
				try { socket.write(encodeWsTextFrame(JSON.stringify(obj))); } catch { /* ignore */ }
			},
			close: () => {
				if (closed) {
					return;
				}
				closed = true;
				try { socket.write(encodeWsControlFrame(0x8)); } catch { /* ignore */ }
				try { socket.end(); } catch { /* ignore */ }
				if (ptyEntry) {
					if (rawTid) {
						ptyEntry.detachClient(wsClient);
					} else {
						ptyEntry.cleanup();
					}
				}
			}
		};

		try {
			const existing = this.livePtys.get(terminalId);
			if (existing && !existing.closed && existing.target === target) {
				ptyEntry = existing;
				ptyEntry.attachClient(wsClient);
			} else {
				ptyEntry = this.createPersistentPty(terminalId, target);
				this.livePtys.set(terminalId, ptyEntry);
				ptyEntry.attachClient(wsClient);
			}
		} catch (err) {
			wsClient.sendJson({ type: 'status', state: 'error', message: err instanceof Error ? err.message : String(err) });
			wsClient.close();
			return;
		}

		const processFrames = () => {
			while (buffer.length >= 2) {
				const opcode = buffer[0] & 0x0f;
				const masked = (buffer[1] & 0x80) !== 0;
				let payloadLen = buffer[1] & 0x7f;
				let offset = 2;
				if (payloadLen === 126) {
					if (buffer.length < 4) { return; }
					payloadLen = buffer.readUInt16BE(2);
					offset = 4;
				} else if (payloadLen === 127) {
					if (buffer.length < 10) { return; }
					payloadLen = Number(buffer.readBigUInt64BE(2));
					offset = 10;
				}
				const maskLen = masked ? 4 : 0;
				if (buffer.length < offset + maskLen + payloadLen) { return; }
				const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
				const raw = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + payloadLen));
				buffer = buffer.subarray(offset + maskLen + payloadLen);
				if (maskKey) {
					for (let i = 0; i < raw.length; i++) {
						raw[i] ^= maskKey[i & 3];
					}
				}
				if (opcode === 0x8) {
					wsClient.close();
					return;
				}
				if (opcode === 0x9) {
					try { socket.write(encodeWsControlFrame(0xA, raw)); } catch { /* ignore */ }
					continue;
				}
				if (opcode === 0x1 && ptyEntry) {
					try {
						const msg = JSON.parse(raw.toString('utf8')) as { type?: string; data?: string; cols?: number; rows?: number };
						if (msg.type === 'input' && typeof msg.data === 'string') {
							ptyEntry.writeInput(msg.data);
						} else if (msg.type === 'resize') {
							ptyEntry.resize(Number(msg.cols) || 100, Number(msg.rows) || 30);
						} else if (msg.type === 'close') {
							ptyEntry.cleanup();
						}
					} catch { /* ignore */ }
				}
			}
		};

		socket.on('data', chunk => {
			buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
			processFrames();
		});
		socket.on('close', () => wsClient.close());
		socket.on('error', () => wsClient.close());
		processFrames();
	}
}
