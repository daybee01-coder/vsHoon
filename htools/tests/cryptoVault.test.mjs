import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { CryptoVault } from '../server/cryptoVault.mjs';

test('CryptoVault encrypts credentials on disk, decrypts with master password, and rejects wrong password', () => {
	const dir = mkdtempSync(join(tmpdir(), 'htools-vault-'));
	try {
		const vault = new CryptoVault(dir);
		assert.equal(vault.isInitialized(), false);

		const { key, syncToken } = vault.initialize('my-secret-pass');
		assert.equal(vault.isInitialized(), true);
		assert.equal(vault.verifySyncToken(syncToken), true);
		assert.equal(vault.verifySyncToken('wrong-token'), false);

		const payload = {
			version: 1,
			nodes: [{ type: 'session', id: 's1', sessionName: '운영서버', hostName: '10.0.0.5', userName: 'admin', password: 'super-secret-password-999' }]
		};
		vault.writeEncrypted('vssh-sessions', payload, key);

		// Disk file must NOT contain plaintext credentials
		const rawOnDisk = readFileSync(vault.storePath('vssh-sessions'), 'utf8');
		assert.equal(rawOnDisk.includes('super-secret-password-999'), false);
		assert.equal(rawOnDisk.includes('10.0.0.5'), false);
		assert.equal(rawOnDisk.includes('htools-vault-v1'), true);

		// Wrong passphrase must fail
		assert.throws(() => vault.unlock('wrong-pass'));

		// Correct passphrase decrypts cleanly
		const unlockedKey = vault.unlock('my-secret-pass');
		const decrypted = vault.readEncrypted('vssh-sessions', unlockedKey, () => ({ version: 1, nodes: [] }));
		assert.deepEqual(decrypted, payload);

		// Master password change re-encrypts all stores
		const nextKey = vault.changeMasterPassword('my-secret-pass', 'new-secret-pass');
		assert.throws(() => vault.unlock('my-secret-pass'));
		assert.deepEqual(vault.readEncrypted('vssh-sessions', nextKey, () => null), payload);
		assert.equal(vault.getSyncToken(nextKey), syncToken);

		// Backup fallback when primary file is corrupted
		vault.writeEncrypted('vssh-sessions', { ...payload, version: 1 }, nextKey);
		writeFileSync(vault.storePath('vssh-sessions'), 'corrupted-not-json', 'utf8');
		const recovered = vault.readEncrypted('vssh-sessions', nextKey, () => null);
		assert.deepEqual(recovered, payload);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
