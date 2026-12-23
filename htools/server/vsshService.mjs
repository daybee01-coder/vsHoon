import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { posix as posixPath } from 'node:path';
import { Client as SshClient } from 'ssh2';

const STORE_NAME = 'vssh-sessions';
const MAX_SCROLLBACK_BYTES = 256 * 1024;
const DETACHED_SESSION_TTL_MS = 30 * 60 * 1000;

function defaultStore() {
	return { version: 1, nodes: [] };
}

function sanitizeSessionForList(node) {
	return {
		type: 'session',
		id: node.id,
		parentId: node.parentId ?? null,
		sessionType: node.sessionType === 'wsl' ? 'wsl' : 'ssh',
		wslTarget: node.wslTarget || '',
		sessionName: node.sessionName,
		hostName: node.hostName,
		portNumber: node.portNumber,
		userName: node.userName,
		authMethod: node.authMethod || 'password',
		privateKeyPath: node.privateKeyPath || '',
		encoding: node.encoding || 'UTF-8',
		useLocalBridge: node.useLocalBridge === true,
		hasPassword: Boolean(node.password),
		hasPrivateKey: Boolean(node.privateKey),
		hasPassphrase: Boolean(node.passphrase)
	};
}

function buildSshConnectConfig(session) {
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

/**
 * Encrypted VSsh session store + live SSH PTY WebSocket & SFTP operations.
 * Credentials are stored encrypted on disk via CryptoVault (`vssh-sessions.enc`)
 * and decrypted in memory only using the unlocked session key.
 */
export class VsshService {
	constructor(vault) {
		this.vault = vault;
		/** @type {Map<string, any>} */
		this.liveTerminals = new Map();
	}

	listLiveTerminals() {
		const list = [];
		for (const entry of this.liveTerminals.values()) {
			if (entry.closed) continue;
			list.push({
				terminalId: entry.terminalId,
				sessionId: entry.sessionId,
				sessionName: entry.sessionName,
				status: entry.status,
				attached: Boolean(entry.ws && entry.ws.readyState === 1),
				detachedAt: entry.detachedAt
			});
		}
		return list;
	}

	closeTerminal(terminalId) {
		const entry = this.liveTerminals.get(terminalId);
		if (!entry) return false;
		entry.destroy();
		return true;
	}

	closeAllTerminals() {
		for (const entry of [...this.liveTerminals.values()]) {
			entry.destroy();
		}
		this.liveTerminals.clear();
	}

	readStore(key) {
		const data = this.vault.readEncrypted(STORE_NAME, key, defaultStore);
		if (!data || !Array.isArray(data.nodes)) {
			return defaultStore();
		}
		return data;
	}

	writeStore(key, store) {
		this.vault.writeEncrypted(STORE_NAME, store, key);
	}

	listTree(key) {
		const store = this.readStore(key);
		const folders = store.nodes
			.filter(n => n.type === 'folder')
			.map(n => ({ type: 'folder', id: n.id, parentId: n.parentId ?? null, name: n.name }))
			.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
		const sessions = store.nodes
			.filter(n => n.type === 'session')
			.map(sanitizeSessionForList)
			.sort((a, b) => a.sessionName.localeCompare(b.sessionName, 'ko'));
		return { folders, sessions };
	}

	getSessionDecrypted(key, id) {
		const store = this.readStore(key);
		const found = store.nodes.find(n => n.type === 'session' && n.id === id);
		if (!found) {
			throw new Error('SSH 세션을 찾을 수 없습니다.');
		}
		return found;
	}

	addFolder(key, { name, parentId = null }) {
		const trimmed = typeof name === 'string' ? name.trim() : '';
		if (!trimmed) throw new Error('폴더 이름을 입력하세요.');
		const store = this.readStore(key);
		const node = { type: 'folder', id: randomUUID(), parentId: parentId || null, name: trimmed };
		store.nodes.push(node);
		this.writeStore(key, store);
		return node;
	}

	renameFolder(key, id, name) {
		const trimmed = typeof name === 'string' ? name.trim() : '';
		if (!trimmed) throw new Error('폴더 이름을 입력하세요.');
		const store = this.readStore(key);
		const folder = store.nodes.find(n => n.type === 'folder' && n.id === id);
		if (!folder) throw new Error('폴더를 찾을 수 없습니다.');
		folder.name = trimmed;
		this.writeStore(key, store);
		return folder;
	}

	moveFolder(key, id, parentId = null) {
		const targetParentId = parentId || null;
		const store = this.readStore(key);
		const folder = store.nodes.find(n => n.type === 'folder' && n.id === id);
		if (!folder) throw new Error('폴더를 찾을 수 없습니다.');
		if (targetParentId) {
			if (targetParentId === id) {
				throw new Error('폴더를 자기 자신 안으로 이동할 수 없습니다.');
			}
			const targetFolder = store.nodes.find(n => n.type === 'folder' && n.id === targetParentId);
			if (!targetFolder) throw new Error('대상 폴더를 찾을 수 없습니다.');
			// Prevent circular hierarchy
			let cursor = targetFolder;
			const seen = new Set([id]);
			while (cursor) {
				if (seen.has(cursor.id)) {
					throw new Error('상위 폴더를 하위 폴더로 이동할 수 없습니다.');
				}
				seen.add(cursor.id);
				cursor = cursor.parentId ? store.nodes.find(n => n.type === 'folder' && n.id === cursor.parentId) : null;
			}
		}
		folder.parentId = targetParentId;
		this.writeStore(key, store);
		return { type: 'folder', id: folder.id, parentId: folder.parentId, name: folder.name };
	}

	moveSession(key, id, parentId = null) {
		const targetParentId = parentId || null;
		const store = this.readStore(key);
		const session = store.nodes.find(n => n.type === 'session' && n.id === id);
		if (!session) throw new Error('세션을 찾을 수 없습니다.');
		if (targetParentId) {
			const targetFolder = store.nodes.find(n => n.type === 'folder' && n.id === targetParentId);
			if (!targetFolder) throw new Error('대상 폴더를 찾을 수 없습니다.');
		}
		session.parentId = targetParentId;
		this.writeStore(key, store);
		return sanitizeSessionForList(session);
	}

	deleteFolder(key, id) {
		const store = this.readStore(key);
		const ids = new Set([id]);
		let grew = true;
		while (grew) {
			grew = false;
			for (const n of store.nodes) {
				if (n.type === 'folder' && n.parentId && ids.has(n.parentId) && !ids.has(n.id)) {
					ids.add(n.id);
					grew = true;
				}
			}
		}
		store.nodes = store.nodes.filter(n => !ids.has(n.id) && !(n.parentId && ids.has(n.parentId)));
		this.writeStore(key, store);
	}

	saveSession(key, input, existingId = null) {
		const sessionType = input.sessionType === 'wsl' ? 'wsl' : 'ssh';
		const sessionName = String(input.sessionName || '').trim();
		if (!sessionName) throw new Error('세션 이름을 입력하세요.');

		const wslTarget = sessionType === 'wsl' ? String(input.wslTarget || input.hostName || '').trim() : '';
		let hostName = String(input.hostName || '').trim();
		let userName = String(input.userName || '').trim();
		let portNumber = Number.parseInt(String(input.portNumber ?? 22), 10);

		if (sessionType === 'wsl') {
			if (!wslTarget) throw new Error('WSL 배포판 이름을 입력하세요.');
			hostName = wslTarget;
			userName = 'WSL';
			portNumber = 0;
		} else {
			if (!hostName) throw new Error('호스트를 입력하세요.');
			if (!userName) throw new Error('사용자명을 입력하세요.');
			if (!Number.isInteger(portNumber) || portNumber < 1 || portNumber > 65535) {
				throw new Error('포트는 1~65535 사이여야 합니다.');
			}
		}
		const authMethod = input.authMethod === 'openssh-key' || input.authMethod === 'ppk' ? input.authMethod : 'password';

		const store = this.readStore(key);
		if (existingId) {
			const idx = store.nodes.findIndex(n => n.type === 'session' && n.id === existingId);
			if (idx === -1) throw new Error('세션을 찾을 수 없습니다.');
			const prev = store.nodes[idx];
			const updated = {
				...prev,
				parentId: input.parentId !== undefined ? (input.parentId || null) : prev.parentId,
				sessionType,
				wslTarget,
				sessionName,
				hostName,
				portNumber,
				userName,
				authMethod,
				privateKeyPath: typeof input.privateKeyPath === 'string' ? input.privateKeyPath.trim() : prev.privateKeyPath,
				encoding: typeof input.encoding === 'string' && input.encoding ? input.encoding : (prev.encoding || 'UTF-8'),
				useLocalBridge: sessionType === 'wsl' ? true : input.useLocalBridge === true,
				password: input.clearPassword ? '' : (typeof input.password === 'string' && input.password.length > 0 ? input.password : prev.password),
				privateKey: input.clearPrivateKey ? '' : (typeof input.privateKey === 'string' && input.privateKey.length > 0 ? input.privateKey : prev.privateKey),
				passphrase: input.clearPassphrase ? '' : (typeof input.passphrase === 'string' && input.passphrase.length > 0 ? input.passphrase : prev.passphrase)
			};
			store.nodes[idx] = updated;
			this.writeStore(key, store);
			return sanitizeSessionForList(updated);
		}

		const node = {
			type: 'session',
			id: randomUUID(),
			parentId: input.parentId || null,
			sessionType,
			wslTarget,
			sessionName,
			hostName,
			portNumber,
			userName,
			authMethod,
			privateKeyPath: typeof input.privateKeyPath === 'string' ? input.privateKeyPath.trim() : '',
			encoding: typeof input.encoding === 'string' && input.encoding ? input.encoding : 'UTF-8',
			useLocalBridge: sessionType === 'wsl' ? true : input.useLocalBridge === true,
			password: typeof input.password === 'string' ? input.password : '',
			privateKey: typeof input.privateKey === 'string' ? input.privateKey : '',
			passphrase: typeof input.passphrase === 'string' ? input.passphrase : ''
		};
		store.nodes.push(node);
		this.writeStore(key, store);
		return sanitizeSessionForList(node);
	}

	deleteSession(key, id) {
		const store = this.readStore(key);
		store.nodes = store.nodes.filter(n => n.id !== id);
		this.writeStore(key, store);
	}

	importFromVshoonJson(key, rawJson) {
		const parsed = typeof rawJson === 'string' ? JSON.parse(rawJson) : rawJson;
		if (!parsed || !Array.isArray(parsed.nodes)) {
			throw new Error('올바른 VSsh sessions.json 형식이 아닙니다.');
		}
		const store = this.readStore(key);
		const existingIds = new Set(store.nodes.map(n => n.id));
		let imported = 0;
		for (const item of parsed.nodes) {
			if (!item || typeof item !== 'object' || !item.id || existingIds.has(item.id)) continue;
			if (item.type === 'folder' && typeof item.name === 'string') {
				store.nodes.push({ type: 'folder', id: item.id, parentId: item.parentId ?? null, name: item.name });
				existingIds.add(item.id);
				imported++;
			} else if (item.type === 'session' && item.hostName && item.userName) {
				store.nodes.push({
					type: 'session',
					id: item.id,
					parentId: item.parentId ?? null,
					sessionName: item.sessionName || item.hostName,
					hostName: item.hostName,
					portNumber: Number(item.portNumber) || 22,
					userName: item.userName,
					authMethod: item.authMethod || 'password',
					privateKeyPath: item.privateKeyPath || '',
					encoding: item.encoding || 'UTF-8',
					password: item.password || '',
					privateKey: item.privateKey || '',
					passphrase: item.passphrase || ''
				});
				existingIds.add(item.id);
				imported++;
			}
		}
		this.writeStore(key, store);
		return { imported };
	}

	/**
	 * Opens or reattaches to an interactive SSH shell bridged over WebSocket.
	 * When `terminalId` is supplied, the underlying SSH connection & PTY remain alive across
	 * browser refreshes or accidental navigation (up to DETACHED_SESSION_TTL_MS) and replay
	 * buffered scrollback upon reattach. Explicit `{ type: 'close' }` or `closeTerminal()`
	 * terminates the SSH session immediately.
	 */
	attachTerminalWebSocket(ws, key, sessionId, overridePassword, options = {}) {
		const terminalId = (typeof options.terminalId === 'string' && options.terminalId.trim())
			? options.terminalId.trim().slice(0, 128)
			: randomUUID();
		const forceReconnect = Boolean(options.reconnect);

		if (forceReconnect && this.liveTerminals.has(terminalId)) {
			this.liveTerminals.get(terminalId).destroy();
		}

		const attachSocketToEntry = (entry, socket) => {
			if (entry.idleTimer) {
				clearTimeout(entry.idleTimer);
				entry.idleTimer = null;
			}
			entry.detachedAt = null;
			const prevWs = entry.ws;
			entry.ws = socket;
			if (prevWs && prevWs !== socket && prevWs.readyState <= 1) {
				try { prevWs.close(1000, 'reattached'); } catch { /* ignore */ }
			}

			const sendToSocket = payload => {
				if (socket.readyState === 1) {
					socket.send(JSON.stringify(payload));
				}
			};

			sendToSocket({
				type: 'status',
				state: entry.status,
				message: entry.statusMessage,
				terminalId: entry.terminalId,
				reattached: entry.hasConnectedOnce
			});
			if (entry.scrollback.length) {
				sendToSocket({ type: 'output', data: entry.scrollback.join('') });
			}

			socket.on('message', raw => {
				let msg;
				try {
					msg = JSON.parse(raw.toString('utf8'));
				} catch {
					return;
				}
				if (msg.type === 'input' && typeof msg.data === 'string' && entry.stream) {
					entry.stream.write(msg.data);
				} else if (msg.type === 'resize') {
					const cols = Math.max(10, Math.min(400, Number(msg.cols) || 80));
					const rows = Math.max(4, Math.min(200, Number(msg.rows) || 24));
					entry.cols = cols;
					entry.rows = rows;
					if (entry.stream) {
						entry.stream.setWindow(rows, cols, 0, 0);
					}
				} else if (msg.type === 'close') {
					entry.destroy();
				}
			});

			const handleDetach = () => {
				if (entry.ws !== socket) return;
				entry.ws = null;
				if (entry.closed) return;
				entry.detachedAt = Date.now();
				if (entry.idleTimer) clearTimeout(entry.idleTimer);
				entry.idleTimer = setTimeout(() => {
					entry.destroy();
				}, DETACHED_SESSION_TTL_MS);
				entry.idleTimer.unref?.();
			};

			socket.on('close', handleDetach);
			socket.on('error', handleDetach);
		};

		const existing = this.liveTerminals.get(terminalId);
		if (existing && !existing.closed && existing.sessionId === sessionId) {
			attachSocketToEntry(existing, ws);
			return;
		}

		let session;
		try {
			session = { ...this.getSessionDecrypted(key, sessionId) };
			if (typeof overridePassword === 'string' && overridePassword) {
				session.password = overridePassword;
			}
		} catch (error) {
			ws.send(JSON.stringify({ type: 'status', state: 'error', message: error.message }));
			ws.close();
			return;
		}

		const client = new SshClient();
		const entry = {
			terminalId,
			sessionId,
			sessionName: session.sessionName,
			client,
			stream: null,
			ws: null,
			scrollback: [],
			scrollbackBytes: 0,
			status: 'connecting',
			statusMessage: `${session.userName}@${session.hostName}:${session.portNumber} 연결 중...`,
			hasConnectedOnce: false,
			detachedAt: null,
			idleTimer: null,
			closed: false,
			cols: 100,
			rows: 30,
			pushOutput: chunkStr => {
				if (!chunkStr) return;
				entry.scrollback.push(chunkStr);
				entry.scrollbackBytes += Buffer.byteLength(chunkStr, 'utf8');
				while (entry.scrollbackBytes > MAX_SCROLLBACK_BYTES && entry.scrollback.length > 1) {
					const dropped = entry.scrollback.shift();
					entry.scrollbackBytes -= Buffer.byteLength(dropped, 'utf8');
				}
				if (entry.ws?.readyState === 1) {
					entry.ws.send(JSON.stringify({ type: 'output', data: chunkStr }));
				}
			},
			setStatus: (state, message) => {
				entry.status = state;
				entry.statusMessage = message;
				if (entry.ws?.readyState === 1) {
					entry.ws.send(JSON.stringify({ type: 'status', state, message, terminalId: entry.terminalId }));
				}
			},
			destroy: () => {
				if (entry.closed) return;
				entry.closed = true;
				if (entry.idleTimer) {
					clearTimeout(entry.idleTimer);
					entry.idleTimer = null;
				}
				this.liveTerminals.delete(terminalId);
				try { entry.stream?.end(); } catch { /* ignore */ }
				try { entry.client.end(); } catch { /* ignore */ }
				if (entry.ws && entry.ws.readyState <= 1) {
					try { entry.ws.close(); } catch { /* ignore */ }
				}
				entry.ws = null;
			}
		};

		this.liveTerminals.set(terminalId, entry);
		attachSocketToEntry(entry, ws);

		client.on('keyboard-interactive', (_name, _instructions, _lang, prompts, finish) => {
			finish(prompts.map(() => session.password || ''));
		});

		client.on('ready', () => {
			entry.hasConnectedOnce = true;
			entry.setStatus('connected', `${session.sessionName} 연결됨`);
			client.shell({ term: 'xterm-256color', cols: entry.cols, rows: entry.rows }, (err, sh) => {
				if (err) {
					entry.setStatus('error', `셸 시작 실패: ${err.message}`);
					entry.destroy();
					return;
				}
				entry.stream = sh;
				sh.on('data', chunk => {
					entry.pushOutput(chunk.toString('utf8'));
				});
				sh.stderr?.on('data', chunk => {
					entry.pushOutput(chunk.toString('utf8'));
				});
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
	}

	/**
	 * Executes a one-shot SFTP action with automatic connection teardown.
	 */
	async withSftp(key, sessionId, fn) {
		const session = this.getSessionDecrypted(key, sessionId);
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

	async sftpList(key, sessionId, remotePath = '.') {
		return this.withSftp(key, sessionId, async sftp => {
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

	async sftpMkdir(key, sessionId, remotePath) {
		return this.withSftp(key, sessionId, sftp => new Promise((resolve, reject) => {
			sftp.mkdir(remotePath, err => err ? reject(err) : resolve({ ok: true }));
		}));
	}

	async sftpRename(key, sessionId, oldPath, newPath) {
		return this.withSftp(key, sessionId, sftp => new Promise((resolve, reject) => {
			sftp.rename(oldPath, newPath, err => err ? reject(err) : resolve({ ok: true }));
		}));
	}

	async sftpDelete(key, sessionId, remotePath, isDirectory = false) {
		return this.withSftp(key, sessionId, async sftp => {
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

	async sftpReadBuffer(key, sessionId, remotePath, maxBytes = 20 * 1024 * 1024) {
		return this.withSftp(key, sessionId, sftp => new Promise((resolve, reject) => {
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

	async sftpWriteBuffer(key, sessionId, remotePath, buffer) {
		return this.withSftp(key, sessionId, sftp => new Promise((resolve, reject) => {
			const stream = sftp.createWriteStream(remotePath);
			stream.on('error', reject);
			stream.on('close', () => resolve({ ok: true, size: buffer.length }));
			stream.end(buffer);
		}));
	}
}
