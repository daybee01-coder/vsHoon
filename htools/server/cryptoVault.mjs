import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ENVELOPE_FORMAT = 'htools-vault-v1';
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 32;
const IV_LEN = 12;
const SALT_LEN = 16;

function deriveKey(passphrase, salt) {
	return scryptSync(passphrase, salt, KEY_LEN, SCRYPT_PARAMS);
}

function hashToken(token) {
	return createHash('sha256').update(token, 'utf8').digest('hex');
}

function atomicWriteFile(filePath, content, createBackup = true) {
	mkdirSync(dirname(filePath), { recursive: true });
	const tempPath = `${filePath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
	const backupPath = `${filePath}.bak`;
	try {
		writeFileSync(tempPath, content, { encoding: 'utf8', mode: 0o600 });
		if (createBackup && existsSync(filePath)) {
			try {
				copyFileSync(filePath, backupPath);
			} catch {
				// Best-effort backup
			}
		}
		renameSync(tempPath, filePath);
	} finally {
		if (existsSync(tempPath)) {
			try {
				unlinkSync(tempPath);
			} catch {
				// Ignore cleanup failure
			}
		}
	}
}

export function encryptJsonWithKey(data, key) {
	const iv = randomBytes(IV_LEN);
	const cipher = createCipheriv('aes-256-gcm', key, iv);
	const plaintext = Buffer.from(JSON.stringify(data), 'utf8');
	const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
	const tag = cipher.getAuthTag();
	return JSON.stringify({
		format: ENVELOPE_FORMAT,
		alg: 'aes-256-gcm',
		iv: iv.toString('base64'),
		tag: tag.toString('base64'),
		data: ciphertext.toString('base64'),
		updatedAt: Date.now()
	}, null, 2) + '\n';
}

export function decryptJsonWithKey(raw, key) {
	const parsed = JSON.parse(raw.replace(/^\ufeff/, ''));
	if (!parsed || parsed.format !== ENVELOPE_FORMAT || parsed.alg !== 'aes-256-gcm') {
		throw new Error('지원하지 않는 암호화 파일 형식입니다.');
	}
	const iv = Buffer.from(parsed.iv, 'base64');
	const tag = Buffer.from(parsed.tag, 'base64');
	const ciphertext = Buffer.from(parsed.data, 'base64');
	const decipher = createDecipheriv('aes-256-gcm', key, iv);
	decipher.setAuthTag(tag);
	const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
	return JSON.parse(plaintext);
}

/**
 * File-based encrypted vault for VSsh and DBConn connection credentials.
 * No database is used: encrypted JSON envelopes are stored on disk under `vaultDir`,
 * and decrypted in memory only after verifying the master passphrase on connect.
 */
export class CryptoVault {
	constructor(vaultDir) {
		this.vaultDir = vaultDir;
		this.metaPath = join(vaultDir, 'vault-meta.json');
		this.autoUnlockKeyPath = join(vaultDir, 'cf-unlock.key');
	}

	isInitialized() {
		return existsSync(this.metaPath);
	}

	readMeta() {
		if (!existsSync(this.metaPath)) {
			return null;
		}
		const parsed = JSON.parse(readFileSync(this.metaPath, 'utf8').replace(/^\ufeff/, ''));
		if (!parsed || parsed.version !== 1 || typeof parsed.salt !== 'string' || typeof parsed.verifier !== 'string') {
			throw new Error('손상된 vault-meta.json 파일입니다.');
		}
		return parsed;
	}

	/**
	 * Initializes the vault with a master passphrase and generates a sync API token
	 * for vs Hoon VSMM / Htools extension integration.
	 */
	initialize(masterPassword) {
		if (this.isInitialized()) {
			throw new Error('이미 마스터 암호가 설정되어 있습니다.');
		}
		if (typeof masterPassword !== 'string' || masterPassword.length < 4) {
			throw new Error('마스터 암호는 최소 4자 이상이어야 합니다.');
		}
		mkdirSync(this.vaultDir, { recursive: true });
		const salt = randomBytes(SALT_LEN);
		const key = deriveKey(masterPassword, salt);
		const verifier = createHash('sha256').update(key).update('htools-verifier-v1').digest('base64');
		const syncToken = `ht_${randomBytes(24).toString('base64url')}`;
		const meta = {
			version: 1,
			kdf: 'scrypt',
			salt: salt.toString('base64'),
			verifier,
			syncTokenHash: hashToken(syncToken),
			createdAt: Date.now(),
			updatedAt: Date.now()
		};
		atomicWriteFile(this.metaPath, JSON.stringify(meta, null, 2) + '\n');
		// Store sync token encrypted inside vault-secrets.enc so unlocked UI can show/copy it later.
		this.writeEncrypted('vault-secrets', { syncToken }, key);
		return { key, syncToken };
	}

	/**
	 * Verifies the master passphrase and returns the derived 32-byte AES-256 key.
	 */
	unlock(masterPassword) {
		const meta = this.readMeta();
		if (!meta) {
			throw new Error('마스터 암호가 아직 설정되지 않았습니다.');
		}
		if (typeof masterPassword !== 'string' || !masterPassword) {
			throw new Error('마스터 암호를 입력하세요.');
		}
		const salt = Buffer.from(meta.salt, 'base64');
		const key = deriveKey(masterPassword, salt);
		const candidate = createHash('sha256').update(key).update('htools-verifier-v1').digest();
		const expected = Buffer.from(meta.verifier, 'base64');
		if (candidate.length !== expected.length || !timingSafeEqual(candidate, expected)) {
			throw new Error('마스터 암호가 올바르지 않습니다.');
		}
		return key;
	}

	/**
	 * Verifies a vs Hoon sync API token without requiring master password in plaintext.
	 */
	verifySyncToken(token) {
		if (typeof token !== 'string' || !token) {
			return false;
		}
		const meta = this.readMeta();
		if (!meta || typeof meta.syncTokenHash !== 'string') {
			return false;
		}
		const candidate = Buffer.from(hashToken(token), 'hex');
		const expected = Buffer.from(meta.syncTokenHash, 'hex');
		return candidate.length === expected.length && timingSafeEqual(candidate, expected);
	}

	getSyncToken(key) {
		const secrets = this.readEncrypted('vault-secrets', key, () => ({ syncToken: '' }));
		return typeof secrets.syncToken === 'string' ? secrets.syncToken : '';
	}

	rotateSyncToken(key) {
		const meta = this.readMeta();
		if (!meta) {
			throw new Error('볼트가 초기화되지 않았습니다.');
		}
		const syncToken = `ht_${randomBytes(24).toString('base64url')}`;
		this.writeEncrypted('vault-secrets', { syncToken }, key);
		meta.syncTokenHash = hashToken(syncToken);
		meta.updatedAt = Date.now();
		atomicWriteFile(this.metaPath, JSON.stringify(meta, null, 2) + '\n');
		return syncToken;
	}

	/**
	 * Changes the master passphrase and re-encrypts all known encrypted store files.
	 */
	changeMasterPassword(currentPassword, newPassword, storeNames = ['vault-secrets', 'vssh-sessions', 'dbconn-profiles']) {
		if (typeof newPassword !== 'string' || newPassword.length < 4) {
			throw new Error('새 마스터 암호는 최소 4자 이상이어야 합니다.');
		}
		const oldKey = this.unlock(currentPassword);
		const meta = this.readMeta();
		const snapshots = new Map();
		for (const name of storeNames) {
			const filePath = this.storePath(name);
			if (existsSync(filePath)) {
				snapshots.set(name, this.readEncrypted(name, oldKey, () => null));
			}
		}

		const newSalt = randomBytes(SALT_LEN);
		const newKey = deriveKey(newPassword, newSalt);
		const newVerifier = createHash('sha256').update(newKey).update('htools-verifier-v1').digest('base64');

		for (const [name, data] of snapshots.entries()) {
			if (data !== null) {
				this.writeEncrypted(name, data, newKey);
			}
		}

		meta.salt = newSalt.toString('base64');
		meta.verifier = newVerifier;
		meta.updatedAt = Date.now();
		atomicWriteFile(this.metaPath, JSON.stringify(meta, null, 2) + '\n');
		if (existsSync(this.autoUnlockKeyPath)) {
			this.saveAutoUnlockKey(newKey);
		}
		return newKey;
	}

	verifyKey(key) {
		if (!Buffer.isBuffer(key) || key.length !== KEY_LEN) {
			return false;
		}
		const meta = this.readMeta();
		if (!meta) {
			return false;
		}
		const candidate = createHash('sha256').update(key).update('htools-verifier-v1').digest();
		const expected = Buffer.from(meta.verifier, 'base64');
		return candidate.length === expected.length && timingSafeEqual(candidate, expected);
	}

	saveAutoUnlockKey(key) {
		if (!this.verifyKey(key)) {
			return;
		}
		atomicWriteFile(this.autoUnlockKeyPath, `${key.toString('base64')}\n`, false);
	}

	readAutoUnlockKey() {
		if (!existsSync(this.autoUnlockKeyPath)) {
			return null;
		}
		try {
			const raw = readFileSync(this.autoUnlockKeyPath, 'utf8').trim();
			const key = Buffer.from(raw, 'base64');
			return this.verifyKey(key) ? key : null;
		} catch {
			return null;
		}
	}

	storePath(name) {
		if (!/^[a-zA-Z0-9_-]+$/.test(name)) {
			throw new Error(`잘못된 저장소 이름입니다: ${name}`);
		}
		return join(this.vaultDir, `${name}.enc`);
	}

	readEncrypted(name, key, defaultFactory) {
		const filePath = this.storePath(name);
		const backupPath = `${filePath}.bak`;
		if (!existsSync(filePath) && !existsSync(backupPath)) {
			return defaultFactory();
		}
		try {
			const raw = readFileSync(filePath, 'utf8');
			return decryptJsonWithKey(raw, key);
		} catch (mainError) {
			if (existsSync(backupPath)) {
				try {
					const raw = readFileSync(backupPath, 'utf8');
					return decryptJsonWithKey(raw, key);
				} catch {
					// Fall through to main error
				}
			}
			throw new Error(`암호화 파일(${name}.enc) 복호화에 실패했습니다: ${mainError instanceof Error ? mainError.message : String(mainError)}`);
		}
	}

	writeEncrypted(name, data, key) {
		const filePath = this.storePath(name);
		const envelope = encryptJsonWithKey(data, key);
		atomicWriteFile(filePath, envelope, true);
	}
}
