import { readFileSync } from 'node:fs';
import { posix as posixPath } from 'node:path';
import { Client as SshClient } from 'ssh2';

export const MAX_SSH_SCROLLBACK_BYTES = 256 * 1024;
export const DETACHED_SSH_TTL_MS = 30 * 60 * 1000;

export function buildSshConnectConfig(session) {
	const cfg = {
		host: session.hostName,
		port: Number(session.portNumber) || 22,
		username: session.userName,
		readyTimeout: 20_000,
		keepaliveInterval: 15_000
	};
	if (session.authMethod === 'openssh-key' || session.authMethod === 'ppk') {
		if (session.privateKey && session.privateKey.trim()) {
			cfg.privateKey = session.privateKey;
		} else if (session.privateKeyPath && session.privateKeyPath.trim()) {
			cfg.privateKey = readFileSync(session.privateKeyPath.trim());
		}
		if (session.passphrase) {
			cfg.passphrase = session.passphrase;
		}
		if (session.password) {
			cfg.password = session.password;
		}
	} else {
		cfg.password = session.password || '';
		cfg.tryKeyboard = true;
	}
	return cfg;
}

export async function withSshSftp(session, fn) {
	return new Promise((resolve, reject) => {
		const client = new SshClient();
		let settled = false;
		const finish = (err, value) => {
			if (settled) return;
			settled = true;
			try { client.end(); } catch { /* ignore */ }
			if (err) reject(err);
			else resolve(value);
		};

		client.on('keyboard-interactive', (_n, _i, _l, prompts, done) => {
			done(prompts.map(() => session.password || ''));
		});
		client.on('error', err => finish(err));
		client.on('ready', () => {
			client.sftp(async (err, sftp) => {
				if (err) return finish(err);
				try {
					const result = await fn(sftp);
					finish(null, result);
				} catch (opErr) {
					finish(opErr);
				}
			});
		});

		try {
			client.connect(buildSshConnectConfig(session));
		} catch (err) {
			finish(err);
		}
	});
}

export async function sftpListWithSession(session, remotePath = '.') {
	return withSshSftp(session, async sftp => {
		const resolvedPath = await new Promise((resolve, reject) => {
			sftp.realpath(remotePath || '.', (err, abs) => err ? reject(err) : resolve(abs));
		});
		const list = await new Promise((resolve, reject) => {
			sftp.readdir(resolvedPath, (err, entries) => err ? reject(err) : resolve(entries));
		});
		const entries = list.map(item => ({
			name: item.filename,
			path: posixPath.join(resolvedPath, item.filename),
			isDirectory: (item.attrs.mode & 0o170000) === 0o040000,
			size: item.attrs.size,
			mtime: (item.attrs.mtime || 0) * 1000,
			mode: (item.attrs.mode & 0o777).toString(8).padStart(3, '0')
		})).sort((a, b) => {
			if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
			return a.name.localeCompare(b.name);
		});
		return { path: resolvedPath, entries };
	});
}

export async function sftpMkdirWithSession(session, remotePath) {
	return withSshSftp(session, sftp => new Promise((resolve, reject) => {
		sftp.mkdir(remotePath, err => err ? reject(err) : resolve({ ok: true }));
	}));
}

export async function sftpRenameWithSession(session, oldPath, newPath) {
	return withSshSftp(session, sftp => new Promise((resolve, reject) => {
		sftp.rename(oldPath, newPath, err => err ? reject(err) : resolve({ ok: true }));
	}));
}

export async function sftpDeleteWithSession(session, remotePath, isDirectory = false) {
	return withSshSftp(session, async sftp => {
		const removeRecursive = async (target, isDir) => {
			if (!isDir) {
				await new Promise((res, rej) => sftp.unlink(target, err => err ? rej(err) : res()));
				return;
			}
			const entries = await new Promise((res, rej) => sftp.readdir(target, (err, list) => err ? rej(err) : res(list)));
			for (const item of entries) {
				const childPath = posixPath.join(target, item.filename);
				const childIsDir = (item.attrs.mode & 0o170000) === 0o040000;
				await removeRecursive(childPath, childIsDir);
			}
			await new Promise((res, rej) => sftp.rmdir(target, err => err ? rej(err) : res()));
		};
		await removeRecursive(remotePath, isDirectory);
		return { ok: true };
	});
}

export async function sftpReadBufferWithSession(session, remotePath, maxBytes = 20 * 1024 * 1024) {
	return withSshSftp(session, sftp => new Promise((resolve, reject) => {
		const chunks = [];
		let total = 0;
		const stream = sftp.createReadStream(remotePath);
		stream.on('data', chunk => {
			total += chunk.length;
			if (total > maxBytes) {
				stream.destroy(new Error(`파일 크기가 제한(${Math.round(maxBytes / 1024 / 1024)}MB)을 초과했습니다.`));
				return;
			}
			chunks.push(chunk);
		});
		stream.on('error', reject);
		stream.on('end', () => resolve(Buffer.concat(chunks)));
	}));
}

export async function sftpWriteBufferWithSession(session, remotePath, buffer) {
	return withSshSftp(session, sftp => new Promise((resolve, reject) => {
		const stream = sftp.createWriteStream(remotePath);
		stream.on('error', reject);
		stream.on('close', () => resolve({ ok: true, size: buffer.length }));
		stream.end(buffer);
	}));
}

/**
 * Creates a persistent SSH terminal instance (supports detach/reattach + scrollback replay)
 * decoupled from any specific WebSocket library (`wsClient` only needs `sendJson(obj)` & `close()`).
 */
export function createPersistentSshEntry(terminalId, session, onDestroy) {
	const client = new SshClient();
	const entry = {
		terminalId,
		sessionId: session.id || terminalId,
		sessionName: session.sessionName || session.hostName,
		client,
		stream: null,
		wsClient: null,
		scrollback: [],
		scrollbackBytes: 0,
		status: 'connecting',
		statusMessage: `${session.userName}@${session.hostName}:${session.portNumber || 22} 연결 중...`,
		hasConnectedOnce: false,
		detachedAt: null,
		idleTimer: null,
		closed: false,
		cols: 100,
		rows: 30,
		pushOutput(chunkStr) {
			if (!chunkStr) return;
			entry.scrollback.push(chunkStr);
			entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
			while (entry.scrollbackBytes > MAX_SSH_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
				const dropped = entry.scrollback.shift();
				entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
			}
			entry.wsClient?.sendJson({ type: 'output', data: chunkStr });
		},
		setStatus(state, message) {
			entry.status = state;
			entry.statusMessage = message;
			entry.wsClient?.sendJson({ type: 'status', state, message, terminalId: entry.terminalId });
		},
		writeInput(data) {
			if (!entry.closed && entry.stream && typeof data === 'string') {
				entry.stream.write(data);
			}
		},
		resize(cols, rows) {
			const c = Math.max(10, Math.min(400, Number(cols) || 80));
			const r = Math.max(4, Math.min(200, Number(rows) || 24));
			entry.cols = c;
			entry.rows = r;
			if (!entry.closed && entry.stream) {
				entry.stream.setWindow(r, c, 0, 0);
			}
		},
		attachClient(wsClient) {
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			entry.detachedAt = null;
			const prev = entry.wsClient;
			entry.wsClient = wsClient;
			if (prev && prev !== wsClient) {
				try { prev.close(); } catch { /* ignore */ }
			}
			wsClient.sendJson({
				type: 'status',
				state: entry.status,
				message: entry.statusMessage,
				terminalId: entry.terminalId,
				reattached: entry.hasConnectedOnce
			});
			if (entry.scrollback.length) {
				wsClient.sendJson({ type: 'output', data: entry.scrollback.join('') });
			}
		},
		detachClient(wsClient) {
			if (entry.wsClient !== wsClient) return;
			entry.wsClient = null;
			if (entry.closed) return;
			entry.detachedAt = Date.now();
			if (entry.idleTimer) clearTimeout(entry.idleTimer);
			entry.idleTimer = setTimeout(() => entry.destroy(), DETACHED_SSH_TTL_MS);
			entry.idleTimer.unref?.();
		},
		destroy() {
			if (entry.closed) return;
			entry.closed = true;
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			onDestroy?.();
			try { entry.stream?.end(); } catch { /* ignore */ }
			try { entry.client.end(); } catch { /* ignore */ }
			const cur = entry.wsClient;
			entry.wsClient = null;
			if (cur) {
				try { cur.close(); } catch { /* ignore */ }
			}
		}
	};

	client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
		finish(prompts.map(() => session.password || ''));
	});

	client.on('ready', () => {
		entry.hasConnectedOnce = true;
		entry.setStatus('connected', `${entry.sessionName} 연결됨`);
		client.shell({ term: 'xterm-256color', cols: entry.cols, rows: entry.rows }, (err, sh) => {
			if (err) {
				entry.setStatus('error', `셸 시작 실패: ${err.message}`);
				entry.destroy();
				return;
			}
			entry.stream = sh;
			sh.on('data', chunk => entry.pushOutput(chunk.toString('utf8')));
			sh.stderr?.on('data', chunk => entry.pushOutput(chunk.toString('utf8')));
			sh.on('close', () => {
				entry.setStatus('disconnected', '원격 셸이 종료되었습니다.');
				entry.destroy();
			});
		});
	});

	client.on('error', err => {
		entry.setStatus('error', `SSH 오류: ${err.message}`);
		entry.destroy();
	});

	client.on('close', () => {
		if (!entry.closed) {
			entry.setStatus('disconnected', 'SSH 연결이 종료되었습니다.');
			entry.destroy();
		}
	});

	try {
		client.connect(buildSshConnectConfig(session));
	} catch (error) {
		entry.setStatus('error', `연결 초기화 실패: ${error.message}`);
		entry.destroy();
	}

	return entry;
}
