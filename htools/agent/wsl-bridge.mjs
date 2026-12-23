import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, join, posix as posixPath, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import {
	dropDbObjects,
	explainDbQuery,
	extractDbObjectsDdl,
	getDbCatalog,
	getDbColumns,
	getDbObjectDetail,
	runDbQuery,
	testDbProfile
} from '../server/dbExecutor.mjs';
import {
	createPersistentSshEntry,
	sftpDeleteWithSession,
	sftpListWithSession,
	sftpMkdirWithSession,
	sftpReadBufferWithSession,
	sftpRenameWithSession,
	sftpWriteBufferWithSession
} from '../server/sshExecutor.mjs';

const execFileAsync = promisify(execFile);
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const HIDDEN_DISTROS = new Set(['docker-desktop', 'docker-desktop-data']);

/**
 * Tiny Python stdlib PTY shim (runs inside WSL on Windows, or directly on Linux/macOS).
 * Reads line-delimited JSON commands from stdin:
 *   {"t":"i","d":"<base64>"} -> writes bytes to PTY master
 *   {"t":"r","c":100,"r":30} -> resizes PTY via TIOCSWINSZ
 * Streams raw PTY output directly to stdout.
 */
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

export function decodeWslOutput(buf) {
	if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xfe) {
		return buf.subarray(2).toString('utf16le');
	}
	let nullCount = 0;
	for (let i = 1; i < buf.length; i += 2) {
		if (buf[i] === 0x00) nullCount++;
	}
	if (buf.length > 4 && nullCount > buf.length / 4) {
		return buf.toString('utf16le');
	}
	return buf.toString('utf8');
}

export async function listLocalTargets() {
	if (process.platform === 'win32') {
		let distros = [];
		try {
			const { stdout } = await execFileAsync(
				'reg.exe',
				['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss', '/s', '/v', 'DistributionName'],
				{ windowsHide: true, encoding: 'buffer', maxBuffer: 1024 * 1024 }
			);
			const text = stdout.toString('utf8').replace(/\0/g, '');
			distros = [...new Set(
				text.split(/\r?\n/)
					.map(line => /DistributionName\s+REG_SZ\s+(.+)$/i.exec(line)?.[1]?.trim())
					.filter(name => name && !HIDDEN_DISTROS.has(name))
			)].sort((a, b) => a.localeCompare(b));
		} catch {
			// Fall back to wsl.exe -l -q
		}
		if (!distros.length) {
			try {
				const { stdout } = await execFileAsync('wsl.exe', ['-l', '-q'], {
					windowsHide: true,
					encoding: 'buffer',
					maxBuffer: 1024 * 1024
				});
				distros = decodeWslOutput(stdout)
					.split(/\r?\n/)
					.map(line => line.replace(/\0/g, '').trim())
					.filter(line => line.length > 0 && !HIDDEN_DISTROS.has(line));
			} catch {
				distros = [];
			}
		}
		return {
			platform: process.platform,
			targets: distros.map(name => ({ id: name, name: `WSL: ${name}`, distro: name, kind: 'wsl' }))
		};
	}

	const shellName = (process.env.SHELL || '/bin/bash').split('/').pop() || 'sh';
	return {
		platform: process.platform,
		targets: [{ id: 'local', name: `Local (${shellName})`, distro: null, kind: 'local' }]
	};
}

// ── Minimal RFC 6455 WebSocket Framing (Zero external dependencies) ───────
function encodeWsTextFrame(text) {
	const payload = Buffer.from(text, 'utf8');
	const len = payload.length;
	let header;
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

function encodeWsControlFrame(opcode, payload = Buffer.alloc(0)) {
	const len = Math.min(125, payload.length);
	const header = Buffer.from([0x80 | opcode, len]);
	return len ? Buffer.concat([header, payload.subarray(0, len)]) : header;
}

function attachRawWebSocket(socket, head, handlers) {
	let buffer = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
	let closed = false;

	const sendJson = obj => {
		if (closed || socket.destroyed) return;
		try {
			socket.write(encodeWsTextFrame(JSON.stringify(obj)));
		} catch { /* ignore */ }
	};
	const close = () => {
		if (closed) return;
		closed = true;
		try { socket.write(encodeWsControlFrame(0x8)); } catch { /* ignore */ }
		try { socket.end(); } catch { /* ignore */ }
		handlers.onClose?.();
	};

	const processFrames = () => {
		while (buffer.length >= 2) {
			const b0 = buffer[0];
			const b1 = buffer[1];
			const opcode = b0 & 0x0f;
			const masked = (b1 & 0x80) !== 0;
			let payloadLen = b1 & 0x7f;
			let offset = 2;
			if (payloadLen === 126) {
				if (buffer.length < 4) return;
				payloadLen = buffer.readUInt16BE(2);
				offset = 4;
			} else if (payloadLen === 127) {
				if (buffer.length < 10) return;
				payloadLen = Number(buffer.readBigUInt64BE(2));
				offset = 10;
			}
			const maskLen = masked ? 4 : 0;
			if (buffer.length < offset + maskLen + payloadLen) return;
			const maskKey = masked ? buffer.subarray(offset, offset + 4) : null;
			const raw = Buffer.from(buffer.subarray(offset + maskLen, offset + maskLen + payloadLen));
			buffer = buffer.subarray(offset + maskLen + payloadLen);

			if (maskKey) {
				for (let i = 0; i < raw.length; i++) {
					raw[i] ^= maskKey[i & 3];
				}
			}

			if (opcode === 0x8) {
				close();
				return;
			}
			if (opcode === 0x9) {
				try { socket.write(encodeWsControlFrame(0xA, raw)); } catch { /* ignore */ }
				continue;
			}
			if (opcode === 0x1) {
				handlers.onText?.(raw.toString('utf8'));
			}
		}
	};

	socket.on('data', chunk => {
		buffer = Buffer.concat([buffer, chunk]);
		processFrames();
	});
	socket.on('close', close);
	socket.on('error', close);
	processFrames();

	return { sendJson, close };
}

// ── Filesystem Mapping (Windows WSL UNC or Local POSIX) ───────────────────
const wslHomeCache = new Map();
const wslRootCache = new Map();

function sanitizeDistroName(name) {
	if (!name || typeof name !== 'string' || /[\\/\0\r\n]/.test(name)) {
		throw new Error('유효하지 않은 WSL 배포판 이름입니다.');
	}
	return name;
}

async function resolveWslUncRoot(distro) {
	const clean = sanitizeDistroName(distro);
	if (wslRootCache.has(clean)) return wslRootCache.get(clean);
	for (const prefix of [`\\\\wsl.localhost\\${clean}`, `\\\\wsl$\\${clean}`]) {
		if (existsSync(prefix)) {
			wslRootCache.set(clean, prefix);
			return prefix;
		}
	}
	// Wake distro once if not yet started
	await execFileAsync('wsl.exe', ['-d', clean, '--', 'true'], { windowsHide: true }).catch(() => undefined);
	for (const prefix of [`\\\\wsl.localhost\\${clean}`, `\\\\wsl$\\${clean}`]) {
		if (existsSync(prefix)) {
			wslRootCache.set(clean, prefix);
			return prefix;
		}
	}
	throw new Error(`WSL 파일시스템(${clean})에 접근할 수 없습니다.`);
}

async function resolveTargetHome(target) {
	if (process.platform === 'win32') {
		const clean = sanitizeDistroName(target);
		if (wslHomeCache.has(clean)) return wslHomeCache.get(clean);
		try {
			const { stdout } = await execFileAsync('wsl.exe', ['-d', clean, '--', 'sh', '-lc', 'printf %s "$HOME"'], {
				windowsHide: true,
				encoding: 'buffer'
			});
			const home = decodeWslOutput(stdout).replace(/\0/g, '').trim() || '/';
			wslHomeCache.set(clean, home);
			return home;
		} catch {
			return '/';
		}
	}
	return homedir() || '/';
}

async function resolveFsPath(target, rawPath) {
	let posixTarget = typeof rawPath === 'string' && rawPath.trim() ? rawPath.trim() : '.';
	if (posixTarget === '.' || posixTarget === '~') {
		posixTarget = await resolveTargetHome(target);
	}
	const normalized = posixPath.normalize(posixTarget.startsWith('/') ? posixTarget : `/${posixTarget}`);

	if (process.platform === 'win32') {
		const root = await resolveWslUncRoot(target);
		const rel = normalized.replace(/^\/+/, '').replace(/\//g, '\\');
		const fsPath = rel ? `${root}\\${rel}` : `${root}\\`;
		return { posix: normalized, fsPath };
	}

	const abs = resolve(normalized);
	const real = await realpath(abs).catch(() => abs);
	return { posix: real, fsPath: real };
}

async function listTargetDir(target, rawPath) {
	const { posix, fsPath } = await resolveFsPath(target, rawPath);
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
		} catch {
			// Broken symlink or unreadable entry
		}
		return { name: d.name, path: childPosix, isDirectory, size, mtime, mode };
	}));
	entries.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
	});
	return { path: posix, entries };
}

// ── Native Host OS Local Filesystem (Windows C:\, D:\ / macOS / Linux) ────
function listHostDrives() {
	if (process.platform !== 'win32') return ['/'];
	const drives = [];
	for (let code = 65; code <= 90; code++) {
		const root = `${String.fromCharCode(code)}:\\`;
		try {
			if (existsSync(root)) drives.push(root);
		} catch { /* ignore inaccessible drive */ }
	}
	return drives.length ? drives : ['C:\\'];
}

function resolveHostLocalPath(rawPath) {
	const trimmed = typeof rawPath === 'string' ? rawPath.trim() : '';
	if (!trimmed || trimmed === '.' || trimmed === '~') {
		if (process.platform === 'win32') {
			return existsSync('D:\\') ? 'D:\\' : (homedir() || 'C:\\');
		}
		return homedir() || '/';
	}
	if (process.platform === 'win32' && /^[a-zA-Z]:$/.test(trimmed)) {
		return `${trimmed.toUpperCase()}\\`;
	}
	return resolve(trimmed);
}

function parentHostLocalPath(fullPath) {
	const parent = dirname(fullPath);
	return parent === fullPath ? null : parent;
}

async function listHostLocalDir(rawPath) {
	const targetDir = resolveHostLocalPath(rawPath);
	const dirents = await readdir(targetDir, { withFileTypes: true });
	const entries = await Promise.all(dirents.map(async d => {
		const childPath = join(targetDir, d.name);
		let size = 0;
		let mtime = 0;
		let isDirectory = d.isDirectory();
		try {
			const st = await stat(childPath);
			size = st.size;
			mtime = Math.round(st.mtimeMs);
			isDirectory = st.isDirectory();
		} catch { /* skip locked system entry metadata */ }
		return { name: d.name, path: childPath, isDirectory, size, mtime };
	}));
	entries.sort((a, b) => {
		if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
		return a.name.localeCompare(b.name, 'ko', { numeric: true, sensitivity: 'base' });
	});
	return {
		path: targetDir,
		parentPath: parentHostLocalPath(targetDir),
		isWindows: process.platform === 'win32',
		drives: listHostDrives(),
		entries
	};
}

async function openHostExplorer(rawPath, options = {}) {
	const target = resolveHostLocalPath(rawPath);
	const st = await stat(target).catch(() => null);
	if (!st) {
		throw new Error(`경로를 찾을 수 없습니다: ${target}`);
	}
	const revealFile = !st.isDirectory() || Boolean(options.select);

	if (process.platform === 'win32') {
		const explorerExe = join(process.env.SystemRoot || 'C:\\Windows', 'explorer.exe');
		const args = revealFile ? [`/select,"${target}"`] : [`"${target}"`];
		const child = spawn(explorerExe, args, {
			detached: true,
			stdio: 'ignore',
			windowsHide: false,
			windowsVerbatimArguments: true
		});
		child.on('error', () => undefined);
		child.unref();
		return target;
	}
	if (process.platform === 'darwin') {
		const args = revealFile ? ['-R', target] : [target];
		const child = spawn('open', args, { detached: true, stdio: 'ignore' });
		child.on('error', () => undefined);
		child.unref();
		return target;
	}
	const dirToOpen = st.isDirectory() ? target : dirname(target);
	const child = spawn('xdg-open', [dirToOpen], { detached: true, stdio: 'ignore' });
	child.on('error', () => undefined);
	child.unref();
	return dirToOpen;
}

async function uploadLocalPathToSshRecursive(session, localSourcePath, remoteTargetDir) {
	const st = await stat(localSourcePath);
	const name = basename(localSourcePath);
	const remoteDest = remoteTargetDir === '/' ? `/${name}` : `${remoteTargetDir.replace(/\/+$/, '')}/${name}`;
	if (!st.isDirectory()) {
		const buf = await readFile(localSourcePath);
		await sftpWriteBufferWithSession(session, remoteDest, buf);
		return 1;
	}
	await sftpMkdirWithSession(session, remoteDest).catch(() => undefined);
	const children = await readdir(localSourcePath);
	let count = 0;
	for (const child of children) {
		count += await uploadLocalPathToSshRecursive(session, join(localSourcePath, child), remoteDest);
	}
	return Math.max(1, count);
}

async function downloadSshPathToLocalRecursive(session, remoteSourcePath, localTargetDir) {
	const name = posixPath.basename(remoteSourcePath) || 'download';
	const localDest = join(localTargetDir, name);
	let isDir = false;
	try {
		await sftpListWithSession(session, remoteSourcePath);
		isDir = true;
	} catch {
		isDir = false;
	}
	if (!isDir) {
		const buf = await sftpReadBufferWithSession(session, remoteSourcePath);
		await mkdir(dirname(localDest), { recursive: true });
		await writeFile(localDest, buf);
		return 1;
	}
	await mkdir(localDest, { recursive: true });
	const listing = await sftpListWithSession(session, remoteSourcePath);
	let count = 0;
	for (const entry of listing.entries) {
		count += await downloadSshPathToLocalRecursive(session, entry.path, localDest);
	}
	return Math.max(1, count);
}

const MAX_PTY_SCROLLBACK_BYTES = 256 * 1024;
const DETACHED_PTY_TTL_MS = 30 * 60 * 1000;

// ── PTY Spawning (Persistent across browser reloads via terminalId) ───────
function createPersistentLocalPty(terminalId, target, onDestroy) {
	let child;
	if (process.platform === 'win32') {
		const distro = sanitizeDistroName(target);
		child = spawn('wsl.exe', ['-d', distro, '--', 'python3', '-u', '-c', PYTHON_PTY_SHIM], {
			windowsHide: true,
			stdio: ['pipe', 'pipe', 'pipe']
		});
	} else {
		child = spawn('python3', ['-u', '-c', PYTHON_PTY_SHIM], {
			stdio: ['pipe', 'pipe', 'pipe'],
			env: { ...process.env, TERM: 'xterm-256color' }
		});
	}

	const entry = {
		terminalId,
		target,
		ws: null,
		closed: false,
		status: 'connected',
		statusMessage: `${target === 'local' ? 'Local Shell' : `WSL: ${target}`} 연결됨`,
		scrollback: [],
		scrollbackBytes: 0,
		idleTimer: null,
		hasAttachedOnce: false,
		pushOutput(chunkStr) {
			if (!chunkStr) return;
			entry.scrollback.push(chunkStr);
			entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
			while (entry.scrollbackBytes > MAX_PTY_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
				const dropped = entry.scrollback.shift();
				entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
			}
			entry.ws?.sendJson({ type: 'output', data: chunkStr });
		},
		writeInput(data) {
			if (entry.closed || !child.stdin?.writable) return;
			const payload = JSON.stringify({ t: 'i', d: Buffer.from(data, 'utf8').toString('base64') });
			child.stdin.write(`${payload}\n`);
		},
		resize(cols, rows) {
			if (entry.closed || !child.stdin?.writable) return;
			const payload = JSON.stringify({ t: 'r', c: Number(cols) || 100, r: Number(rows) || 30 });
			child.stdin.write(`${payload}\n`);
		},
		attachWs(ws) {
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			const prevWs = entry.ws;
			entry.ws = ws;
			if (prevWs && prevWs !== ws) {
				try { prevWs.close(); } catch { /* ignore */ }
			}
			const reattached = entry.hasAttachedOnce;
			entry.hasAttachedOnce = true;
			ws.sendJson({ type: 'status', state: entry.status, message: entry.statusMessage, terminalId, reattached });
			if (entry.scrollback.length) {
				ws.sendJson({ type: 'output', data: entry.scrollback.join('') });
			}
		},
		detachWs(ws) {
			if (entry.ws !== ws) return;
			entry.ws = null;
			if (entry.closed) return;
			if (entry.idleTimer) clearTimeout(entry.idleTimer);
			entry.idleTimer = setTimeout(() => entry.cleanup(), DETACHED_PTY_TTL_MS);
			entry.idleTimer.unref?.();
		},
		cleanup() {
			if (entry.closed) return;
			entry.closed = true;
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			onDestroy?.();
			try { child.stdin?.end(); } catch { /* ignore */ }
			try { child.kill(); } catch { /* ignore */ }
			const curWs = entry.ws;
			entry.ws = null;
			if (curWs) {
				try { curWs.close(); } catch { /* ignore */ }
			}
		}
	};

	child.stdout.on('data', chunk => {
		entry.pushOutput(chunk.toString('utf8'));
	});
	child.stderr.on('data', chunk => {
		entry.pushOutput(chunk.toString('utf8'));
	});
	child.on('error', err => {
		entry.status = 'error';
		entry.statusMessage = `WSL 실행 오류: ${err.message}`;
		entry.ws?.sendJson({ type: 'status', state: 'error', message: entry.statusMessage, terminalId });
		entry.cleanup();
	});
	child.on('close', () => {
		entry.status = 'disconnected';
		entry.statusMessage = 'WSL 셸이 종료되었습니다.';
		entry.ws?.sendJson({ type: 'status', state: 'disconnected', message: entry.statusMessage, terminalId });
		entry.cleanup();
	});

	return entry;
}

// ── HTTP Helpers ──────────────────────────────────────────────────────────
async function readBodyBuffer(req, maxBytes = 50 * 1024 * 1024) {
	const chunks = [];
	let total = 0;
	for await (const chunk of req) {
		total += chunk.length;
		if (total > maxBytes) throw new Error('요청 본문이 허용 크기를 초과했습니다.');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

async function readJsonBody(req) {
	const buf = await readBodyBuffer(req, 5 * 1024 * 1024);
	return buf.length ? JSON.parse(buf.toString('utf8')) : {};
}

function sendJson(res, statusCode, payload) {
	res.writeHead(statusCode, {
		'Content-Type': 'application/json; charset=utf-8',
		'Cache-Control': 'no-store'
	});
	res.end(JSON.stringify(payload));
}

function safeTokenEqual(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string') return false;
	const ab = Buffer.from(a);
	const bb = Buffer.from(b);
	if (ab.length !== bb.length) return false;
	return timingSafeEqual(ab, bb);
}

/**
 * Creates a localhost-only (127.0.0.1) WSL Bridge server with token auth,
 * CORS + Private Network Access headers, raw RFC6455 WebSocket PTY, and FS APIs.
 */
export function createLocalWslBridge(options = {}) {
	const host = '127.0.0.1';
	const port = options.port ?? 3081;
	const token = options.token || randomBytes(24).toString('hex');

	function verifyToken(req, urlObj) {
		const headerToken = req.headers['x-htools-agent-token'];
		const queryToken = urlObj.searchParams.get('token');
		const provided = typeof headerToken === 'string' && headerToken.trim()
			? headerToken.trim()
			: (queryToken || '').trim();
		return safeTokenEqual(provided, token);
	}

	const server = createServer(async (req, res) => {
		// Allow remote HTTPS/HTTP Htools pages to reach 127.0.0.1 cleanly (CORS + Chrome PNA)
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

		const urlObj = new URL(req.url || '/', `http://${host}`);
		const pathname = urlObj.pathname;

		try {
			if (req.method === 'GET' && pathname === '/health') {
				sendJson(res, 200, { ok: true, service: 'htools-local-wsl-bridge', platform: process.platform, requiresToken: true });
				return;
			}

			if (!verifyToken(req, urlObj)) {
				sendJson(res, 401, { error: '유효한 로컬 브리지 토큰이 필요합니다.' });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/wsl/distros') {
				sendJson(res, 200, await listLocalTargets());
				return;
			}

			// ── Native Host OS Local File Explorer (/api/local-fs/*) ────────────
			if (req.method === 'GET' && pathname === '/api/local-fs/list') {
				const rawPath = urlObj.searchParams.get('path') || '.';
				sendJson(res, 200, await listHostLocalDir(rawPath));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/mkdir') {
				const body = await readJsonBody(req);
				const target = resolveHostLocalPath(body.path);
				await mkdir(target, { recursive: true });
				sendJson(res, 200, { ok: true, path: target });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/rename') {
				const body = await readJsonBody(req);
				await rename(resolveHostLocalPath(body.oldPath), resolveHostLocalPath(body.newPath));
				sendJson(res, 200, { ok: true });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/delete') {
				const body = await readJsonBody(req);
				const target = resolveHostLocalPath(body.path);
				const info = await lstat(target);
				if (info.isDirectory()) await rm(target, { recursive: true, force: true });
				else await unlink(target);
				sendJson(res, 200, { ok: true });
				return;
			}
			if (req.method === 'GET' && pathname === '/api/local-fs/read-text') {
				const target = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const buf = await readFile(target);
				if (buf.length > 5 * 1024 * 1024) {
					sendJson(res, 400, { error: '5MB를 초과하는 파일은 편집기로 열 수 없습니다.' });
					return;
				}
				sendJson(res, 200, { path: target, content: buf.toString('utf8') });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/write-text') {
				const body = await readJsonBody(req);
				const target = resolveHostLocalPath(body.path);
				await writeFile(target, typeof body.content === 'string' ? body.content : '', 'utf8');
				sendJson(res, 200, { ok: true });
				return;
			}
			if (req.method === 'GET' && pathname === '/api/local-fs/download') {
				const target = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const data = await readFile(target);
				const fileName = basename(target) || 'download';
				res.writeHead(200, {
					'Content-Type': 'application/octet-stream',
					'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
					'Content-Length': String(data.length)
				});
				res.end(data);
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/upload') {
				const target = resolveHostLocalPath(urlObj.searchParams.get('path'));
				const data = await readBodyBuffer(req, 50 * 1024 * 1024);
				await mkdir(dirname(target), { recursive: true });
				await writeFile(target, data);
				sendJson(res, 200, { ok: true, size: data.length, path: target });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/open-explorer') {
				const body = await readJsonBody(req).catch(() => ({}));
				const openedPath = await openHostExplorer(body.path || '.', { select: Boolean(body.select) });
				sendJson(res, 200, { ok: true, path: openedPath });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/transfer-to-wsl') {
				const body = await readJsonBody(req);
				const localSource = resolveHostLocalPath(body.localPath);
				const name = basename(localSource);
				const remoteDir = String(body.remoteDir || '/');
				const destPosix = remoteDir === '/' ? `/${name}` : `${remoteDir.replace(/\/+$/, '')}/${name}`;
				const { fsPath } = await resolveFsPath(body.wslTarget || 'local', destPosix);
				await cp(localSource, fsPath, { recursive: true, force: true });
				sendJson(res, 200, { ok: true, destPath: destPosix });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/transfer-from-wsl') {
				const body = await readJsonBody(req);
				const { posix, fsPath } = await resolveFsPath(body.wslTarget || 'local', body.remotePath);
				const name = posixPath.basename(posix) || 'item';
				const localDir = resolveHostLocalPath(body.localDir || '.');
				const localDest = join(localDir, name);
				await cp(fsPath, localDest, { recursive: true, force: true });
				sendJson(res, 200, { ok: true, destPath: localDest });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/transfer-to-ssh') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				const localSource = resolveHostLocalPath(body.localPath);
				const count = await uploadLocalPathToSshRecursive(session, localSource, String(body.remoteDir || '/'));
				sendJson(res, 200, { ok: true, count });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/local-fs/transfer-from-ssh') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				const localDir = resolveHostLocalPath(body.localDir || '.');
				const count = await downloadSshPathToLocalRecursive(session, String(body.remotePath || ''), localDir);
				sendJson(res, 200, { ok: true, count });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/fs/list') {
				const target = urlObj.searchParams.get('target') || 'local';
				const remotePath = urlObj.searchParams.get('path') || '.';
				sendJson(res, 200, await listTargetDir(target, remotePath));
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/mkdir') {
				const body = await readJsonBody(req);
				const { fsPath } = await resolveFsPath(body.target || 'local', body.path);
				await mkdir(fsPath);
				sendJson(res, 200, { ok: true });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/rename') {
				const body = await readJsonBody(req);
				const from = await resolveFsPath(body.target || 'local', body.oldPath);
				const to = await resolveFsPath(body.target || 'local', body.newPath);
				await rename(from.fsPath, to.fsPath);
				sendJson(res, 200, { ok: true });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/delete') {
				const body = await readJsonBody(req);
				const { fsPath } = await resolveFsPath(body.target || 'local', body.path);
				const info = await lstat(fsPath);
				if (info.isDirectory()) {
					await rm(fsPath, { recursive: true, force: true });
				} else {
					await unlink(fsPath);
				}
				sendJson(res, 200, { ok: true });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/fs/read-text') {
				const target = urlObj.searchParams.get('target') || 'local';
				const remotePath = urlObj.searchParams.get('path');
				const { fsPath } = await resolveFsPath(target, remotePath);
				const buf = await readFile(fsPath);
				if (buf.length > 5 * 1024 * 1024) {
					sendJson(res, 400, { error: '5MB를 초과하는 파일은 편집기로 열 수 없습니다.' });
					return;
				}
				sendJson(res, 200, { content: buf.toString('utf8') });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/fs/write-text') {
				const body = await readJsonBody(req);
				const { fsPath } = await resolveFsPath(body.target || 'local', body.path);
				await writeFile(fsPath, typeof body.content === 'string' ? body.content : '', 'utf8');
				sendJson(res, 200, { ok: true });
				return;
			}

			if (req.method === 'GET' && pathname === '/api/fs/download') {
				const target = urlObj.searchParams.get('target') || 'local';
				const remotePath = urlObj.searchParams.get('path');
				const { posix, fsPath } = await resolveFsPath(target, remotePath);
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
				const remotePath = urlObj.searchParams.get('path');
				const { fsPath } = await resolveFsPath(target, remotePath);
				const data = await readBodyBuffer(req, 50 * 1024 * 1024);
				await writeFile(fsPath, data);
				sendJson(res, 200, { ok: true, size: data.length });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/wsl/close') {
				const body = await readJsonBody(req).catch(() => ({}));
				const tid = body.terminalId || urlObj.searchParams.get('terminalId') || '';
				if (tid && livePtys.has(tid)) {
					livePtys.get(tid).cleanup();
					sendJson(res, 200, { ok: true, closed: true });
				} else if (!tid) {
					for (const entry of [...livePtys.values()]) entry.cleanup();
					livePtys.clear();
					sendJson(res, 200, { ok: true, closedAll: true });
				} else {
					sendJson(res, 200, { ok: true, closed: false });
				}
				return;
			}

			// ── Loopback SSH / SFTP (connects directly from this PC's network) ──
			if (req.method === 'POST' && pathname === '/api/ssh/prepare') {
				const body = await readJsonBody(req);
				if (!body?.session || !body.session.hostName) {
					sendJson(res, 400, { error: '유효한 SSH 세션 정보가 필요합니다.' });
					return;
				}
				const ticketId = randomBytes(16).toString('hex');
				sshTickets.set(ticketId, { session: body.session, createdAt: Date.now() });
				if (body.session.id) {
					sshSessionsById.set(String(body.session.id), body.session);
				}
				// Prune expired unused tickets older than 10 minutes
				const cutoff = Date.now() - 10 * 60 * 1000;
				for (const [k, v] of sshTickets.entries()) {
					if (v.createdAt < cutoff) sshTickets.delete(k);
				}
				sendJson(res, 200, { ok: true, ticketId });
				return;
			}

			if (req.method === 'POST' && pathname === '/api/ssh/close') {
				const body = await readJsonBody(req).catch(() => ({}));
				const tid = body.terminalId || urlObj.searchParams.get('terminalId') || '';
				if (tid && liveSshTerminals.has(tid)) {
					liveSshTerminals.get(tid).destroy();
					sendJson(res, 200, { ok: true, closed: true });
				} else if (!tid) {
					for (const entry of [...liveSshTerminals.values()]) entry.destroy();
					liveSshTerminals.clear();
					sendJson(res, 200, { ok: true, closedAll: true });
				} else {
					sendJson(res, 200, { ok: true, closed: false });
				}
				return;
			}

			if (req.method === 'POST' && pathname === '/api/ssh/sftp/list') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				if (session.id) sshSessionsById.set(String(session.id), session);
				sendJson(res, 200, await sftpListWithSession(session, body.path || '.'));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/mkdir') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				sendJson(res, 200, await sftpMkdirWithSession(session, body.path));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/rename') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				sendJson(res, 200, await sftpRenameWithSession(session, body.oldPath, body.newPath));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/delete') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				sendJson(res, 200, await sftpDeleteWithSession(session, body.path, Boolean(body.isDirectory)));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/read-text') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				const buf = await sftpReadBufferWithSession(session, body.path, 2 * 1024 * 1024);
				sendJson(res, 200, { path: body.path, content: buf.toString('utf8') });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/write-text') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				const buf = Buffer.from(String(body.content ?? ''), 'utf8');
				sendJson(res, 200, await sftpWriteBufferWithSession(session, body.path, buf));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/download') {
				const body = await readJsonBody(req);
				const session = body.session || sshSessionsById.get(String(body.sessionId || ''));
				if (!session) { sendJson(res, 400, { error: 'SSH 세션 정보가 없습니다.' }); return; }
				const buf = await sftpReadBufferWithSession(session, body.path);
				const fileName = posixPath.basename(body.path || '') || 'download';
				res.writeHead(200, {
					'Content-Type': 'application/octet-stream',
					'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
					'Content-Length': String(buf.length)
				});
				res.end(buf);
				return;
			}
			if (req.method === 'POST' && pathname === '/api/ssh/sftp/upload') {
				const sessionId = urlObj.searchParams.get('sessionId') || '';
				const ticketId = urlObj.searchParams.get('ticketId') || '';
				const remotePath = urlObj.searchParams.get('path') || '';
				const session = sshSessionsById.get(sessionId) || sshTickets.get(ticketId)?.session;
				if (!session) { sendJson(res, 400, { error: '로컬 브리지 SSH 세션 정보가 없습니다. 터미널을 다시 연결하세요.' }); return; }
				const data = await readBodyBuffer(req, 50 * 1024 * 1024);
				sendJson(res, 200, await sftpWriteBufferWithSession(session, remotePath, data));
				return;
			}

			// ── Loopback DBConn (connects directly from this PC's network) ──────
			if (req.method === 'POST' && pathname === '/api/db/test') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await testDbProfile(body.profile));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/catalog') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await getDbCatalog(body.profile));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/columns') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, { columns: await getDbColumns(body.profile, body.schema, body.table) });
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/query') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await runDbQuery(body.profile, body.sql, body.maxRows));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/explain') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await explainDbQuery(body.profile, body.sql, Boolean(body.analyze)));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/objects/detail') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await getDbObjectDetail(body.profile, body.ref));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/objects/ddl') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await extractDbObjectsDdl(body.profile, body.objects));
				return;
			}
			if (req.method === 'POST' && pathname === '/api/db/objects/drop') {
				const body = await readJsonBody(req);
				if (!body?.profile) { sendJson(res, 400, { error: 'DB 프로필 정보가 필요합니다.' }); return; }
				sendJson(res, 200, await dropDbObjects(body.profile, body.objects));
				return;
			}

			sendJson(res, 404, { error: '알 수 없는 로컬 브리지 경로입니다.' });
		} catch (err) {
			sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
		}
	});

	const livePtys = new Map();
	const liveSshTerminals = new Map();
	const sshTickets = new Map();
	const sshSessionsById = new Map();

	server.on('upgrade', (req, socket, head) => {
		const urlObj = new URL(req.url || '/', `http://${host}`);
		const isWslWs = urlObj.pathname === '/ws/wsl';
		const isSshWs = urlObj.pathname === '/ws/ssh';
		if ((!isWslWs && !isSshWs) || !verifyToken(req, urlObj)) {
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

		if (isSshWs) {
			const rawTid = (urlObj.searchParams.get('terminalId') || '').trim().slice(0, 128);
			const terminalId = rawTid || `ssh-${randomBytes(8).toString('hex')}`;
			const ticketId = (urlObj.searchParams.get('ticketId') || '').trim();
			const forceReconnect = urlObj.searchParams.get('reconnect') === '1';

			if (forceReconnect && liveSshTerminals.has(terminalId)) {
				liveSshTerminals.get(terminalId).destroy();
			}

			let sshEntry = null;
			const ws = attachRawWebSocket(socket, head, {
				onText(raw) {
					let msg;
					try { msg = JSON.parse(raw); } catch { return; }
					if (msg.type === 'input' && typeof msg.data === 'string') {
						sshEntry?.writeInput(msg.data);
					} else if (msg.type === 'resize') {
						sshEntry?.resize(msg.cols, msg.rows);
					} else if (msg.type === 'close') {
						sshEntry?.destroy();
					}
				},
				onClose() {
					if (sshEntry) {
						if (rawTid) {
							sshEntry.detachClient(ws);
						} else {
							sshEntry.destroy();
						}
					}
				}
			});

			const existing = liveSshTerminals.get(terminalId);
			if (existing && !existing.closed) {
				sshEntry = existing;
				sshEntry.attachClient(ws);
				return;
			}

			const ticket = sshTickets.get(ticketId);
			if (!ticket?.session) {
				ws.sendJson({ type: 'status', state: 'error', message: '로컬 브리지 SSH 연결 티켓이 만료되었거나 유효하지 않습니다.' });
				ws.close();
				return;
			}
			sshTickets.delete(ticketId);
			sshEntry = createPersistentSshEntry(terminalId, ticket.session, () => {
				liveSshTerminals.delete(terminalId);
			});
			liveSshTerminals.set(terminalId, sshEntry);
			sshEntry.attachClient(ws);
			return;
		}

		const target = urlObj.searchParams.get('target') || 'local';
		const rawTid = (urlObj.searchParams.get('terminalId') || '').trim().slice(0, 128);
		const terminalId = rawTid || `wsl-${randomBytes(8).toString('hex')}`;
		const forceReconnect = urlObj.searchParams.get('reconnect') === '1';

		if (forceReconnect && livePtys.has(terminalId)) {
			livePtys.get(terminalId).cleanup();
		}

		let ptyEntry = null;
		const ws = attachRawWebSocket(socket, head, {
			onText(raw) {
				let msg;
				try { msg = JSON.parse(raw); } catch { return; }
				if (msg.type === 'input' && typeof msg.data === 'string') {
					ptyEntry?.writeInput(msg.data);
				} else if (msg.type === 'resize') {
					ptyEntry?.resize(msg.cols, msg.rows);
				} else if (msg.type === 'close') {
					ptyEntry?.cleanup();
				}
			},
			onClose() {
				if (ptyEntry) {
					if (rawTid) {
						ptyEntry.detachWs(ws);
					} else {
						ptyEntry.cleanup();
					}
				}
			}
		});

		try {
			const existing = livePtys.get(terminalId);
			if (existing && !existing.closed && existing.target === target) {
				ptyEntry = existing;
				ptyEntry.attachWs(ws);
			} else {
				ptyEntry = createPersistentLocalPty(terminalId, target, () => {
					livePtys.delete(terminalId);
				});
				livePtys.set(terminalId, ptyEntry);
				ptyEntry.attachWs(ws);
			}
		} catch (err) {
			ws.sendJson({ type: 'status', state: 'error', message: err instanceof Error ? err.message : String(err) });
			ws.close();
		}
	});

	return {
		token,
		async start() {
			await new Promise((resolveStart, rejectStart) => {
				server.once('error', rejectStart);
				server.listen(port, host, () => {
					server.off('error', rejectStart);
					resolveStart();
				});
			});
			const addr = server.address();
			return { host, port: addr.port, url: `http://${host}:${addr.port}`, token };
		},
		async close() {
			for (const p of [...livePtys.values()]) {
				try { p.cleanup(); } catch { /* ignore */ }
			}
			livePtys.clear();
			for (const s of [...liveSshTerminals.values()]) {
				try { s.destroy(); } catch { /* ignore */ }
			}
			liveSshTerminals.clear();
			sshTickets.clear();
			sshSessionsById.clear();
			await new Promise(r => server.close(() => r()));
		}
	};
}

const AGENT_DIR = join(homedir(), '.vshoon');
const AGENT_CFG_FILE = join(AGENT_DIR, 'htools-agent.json');
const AGENT_PID_FILE = join(AGENT_DIR, 'htools-agent.pid');

function getCurrentScriptPath() {
	if (typeof __filename === 'string' && __filename) return __filename;
	if (typeof import.meta?.url === 'string' && import.meta.url) return fileURLToPath(import.meta.url);
	return resolve(process.argv[1] || 'htools-agent.cjs');
}

function getInstalledScriptPath(currentScript) {
	return join(AGENT_DIR, currentScript.endsWith('.cjs') ? 'htools-agent.cjs' : 'htools-agent.mjs');
}

function isRunningAsMain() {
	if (typeof require === 'function' && typeof module === 'object' && require.main === module) {
		return true;
	}
	try {
		return Boolean(process.argv[1] && resolve(process.argv[1]) === resolve(getCurrentScriptPath()));
	} catch {
		return false;
	}
}

function loadOrCreateAgentToken() {
	try {
		if (existsSync(AGENT_CFG_FILE)) {
			const parsed = JSON.parse(readFileSync(AGENT_CFG_FILE, 'utf8'));
			if (typeof parsed.token === 'string' && parsed.token.length >= 24) {
				return parsed.token;
			}
		}
	} catch { /* regenerate */ }
	const token = randomBytes(24).toString('hex');
	mkdirSync(AGENT_DIR, { recursive: true });
	writeFileSync(AGENT_CFG_FILE, JSON.stringify({ token }, null, '\t') + '\n', { encoding: 'utf8', mode: 0o600 });
	try { chmodSync(AGENT_CFG_FILE, 0o600); } catch { /* Windows ignores chmod */ }
	return token;
}

function readRunningPid() {
	try {
		if (!existsSync(AGENT_PID_FILE)) return null;
		const pid = Number.parseInt(readFileSync(AGENT_PID_FILE, 'utf8').trim(), 10);
		if (!Number.isInteger(pid) || pid <= 0) return null;
		process.kill(pid, 0);
		return pid;
	} catch {
		return null;
	}
}

function stopBackgroundAgent() {
	const pid = readRunningPid();
	if (!pid) {
		try { if (existsSync(AGENT_PID_FILE)) unlinkSync(AGENT_PID_FILE); } catch { /* ignore */ }
		return false;
	}
	try { process.kill(pid, 'SIGTERM'); } catch { /* ignore */ }
	try { if (existsSync(AGENT_PID_FILE)) unlinkSync(AGENT_PID_FILE); } catch { /* ignore */ }
	return true;
}

function startBackgroundAgent(scriptPath, port, token) {
	const existing = readRunningPid();
	if (existing) {
		console.log(`[htools-agent] 이미 백그라운드 실행 중입니다 (PID ${existing})`);
		console.log(`[htools-agent] 주소: http://127.0.0.1:${port}`);
		console.log(`[htools-agent] 토큰: ${token}`);
		return;
	}
	const child = spawn(process.execPath, [scriptPath, '--serve'], {
		detached: true,
		stdio: 'ignore',
		windowsHide: true,
		env: { ...process.env, HTOOLS_AGENT_PORT: String(port), HTOOLS_AGENT_TOKEN: token }
	});
	child.unref();
	mkdirSync(AGENT_DIR, { recursive: true });
	writeFileSync(AGENT_PID_FILE, `${child.pid}\n`, 'utf8');
	console.log(`[htools-agent] 백그라운드에서 실행을 시작했습니다 (PID ${child.pid}) — 이제 cmd 창을 닫아도 연결이 유지됩니다.`);
	console.log(`[htools-agent] 주소: http://127.0.0.1:${port}`);
	console.log(`[htools-agent] 토큰: ${token}`);
	console.log(`[htools-agent] 중지: node ${scriptPath.endsWith('.cjs') ? 'htools-agent.cjs' : 'htools-agent.mjs'} --stop`);
}

// Standalone CLI entry: `node htools-agent.cjs [--start | --stop | --status | --install | --uninstall]`
if (isRunningAsMain()) {
	(async () => {
		const args = new Set(process.argv.slice(2));
		const port = Number(process.env.HTOOLS_AGENT_PORT) || 3081;
		const token = process.env.HTOOLS_AGENT_TOKEN || loadOrCreateAgentToken();
		const currentScript = getCurrentScriptPath();
		const installedScript = getInstalledScriptPath(currentScript);

		if (args.has('--stop')) {
			const stopped = stopBackgroundAgent();
			console.log(stopped ? '[htools-agent] 백그라운드 브리지를 종료했습니다.' : '[htools-agent] 실행 중인 백그라운드 브리지가 없습니다.');
			process.exit(0);
		}

		if (args.has('--status')) {
			const pid = readRunningPid();
			console.log(pid
				? `[htools-agent] 실행 중 (PID ${pid}) · http://127.0.0.1:${port}\n[htools-agent] 토큰: ${token}`
				: '[htools-agent] 중지됨');
			process.exit(0);
		}

		if (args.has('--install')) {
			stopBackgroundAgent();
			mkdirSync(AGENT_DIR, { recursive: true });
			if (resolve(currentScript) !== resolve(installedScript)) {
				copyFileSync(currentScript, installedScript);
			}
			console.log(`[htools-agent] 에이전트를 설치했습니다: ${installedScript}`);
			startBackgroundAgent(installedScript, port, token);
			if (process.platform === 'win32') {
				console.log('[htools-agent] 재부팅 시 자동 실행하려면 Windows 작업 스케줄러에 아래 프로그램을 등록하세요:');
				console.log(`  프로그램: ${process.execPath}`);
				console.log(`  인수:     "${installedScript}" --serve`);
			}
			process.exit(0);
		}

		if (args.has('--uninstall')) {
			stopBackgroundAgent();
			if (existsSync(installedScript)) {
				try { unlinkSync(installedScript); } catch { /* ignore */ }
			}
			console.log('[htools-agent] 백그라운드 에이전트를 중지 및 정리했습니다.');
			console.log('[htools-agent] Windows 작업 스케줄러에 등록한 작업이 있다면 작업 스케줄러에서 삭제하세요.');
			process.exit(0);
		}

		if (args.has('--start') || args.has('-d') || args.has('--daemon')) {
			startBackgroundAgent(currentScript, port, token);
			process.exit(0);
		}

		// Default foreground (`--serve` or plain run)
		mkdirSync(AGENT_DIR, { recursive: true });
		writeFileSync(AGENT_PID_FILE, `${process.pid}\n`, 'utf8');
		const bridge = createLocalWslBridge({ port, token });
		const info = await bridge.start();
		if (!args.has('--serve')) {
			console.log(`[htools-agent] 로컬 브리지(WSL · SSH · DB) 실행 중: ${info.url}`);
			console.log(`[htools-agent] 브리지 토큰 (Htools 설정에 1회 입력): ${info.token}`);
			console.log(`[htools-agent] 팁: 창을 닫아도 유지하려면 node ${currentScript.endsWith('.cjs') ? 'htools-agent.cjs' : 'htools-agent.mjs'} --install`);
		}
		const shutdown = async () => {
			try { if (existsSync(AGENT_PID_FILE)) unlinkSync(AGENT_PID_FILE); } catch { /* ignore */ }
			await bridge.close();
			process.exit(0);
		};
		process.on('SIGINT', shutdown);
		process.on('SIGTERM', shutdown);
	})();
}
