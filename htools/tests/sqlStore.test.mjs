import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { SqlStore } from '../server/sqlStore.mjs';

test('SqlStore persists SQL pages as blob files, reconciles external files, and cleans up by mode', () => {
	const tmp = mkdtempSync(join(tmpdir(), 'htools-sqlstore-'));
	try {
		const store = new SqlStore(tmp);

		// 1. Create empty & non-empty SQL pages
		const f1 = store.createFile({ title: '조회쿼리', sql: 'SELECT * FROM users;', profileId: 'p-1' });
		const f2 = store.createFile({ title: '빈탭', sql: '   \n  ', profileId: null });
		const f3 = store.createFile({ title: '오래된쿼리', sql: 'SELECT 1;' });

		assert.ok(existsSync(join(tmp, f1.fileName)));
		assert.equal(f1.isEmpty, false);
		assert.equal(f2.isEmpty, true);

		// 2. Update content & rename
		const updated = store.updateFile(f1.id, { title: '사용자조회', sql: 'SELECT id, name FROM users;' });
		assert.equal(updated.title, '사용자조회');
		assert.equal(updated.sql, 'SELECT id, name FROM users;');

		// 3. Reconcile externally dropped .sql file
		writeFileSync(join(tmp, 'external_report.sql'), 'SELECT COUNT(*) FROM orders;', 'utf8');
		const listed = store.listFiles({ includeContent: true });
		assert.equal(listed.totalCount, 4);
		assert.equal(listed.emptyCount, 1);
		assert.ok(listed.files.some(f => f.fileName === 'external_report.sql' && f.sql.includes('orders')));

		// 4. Cleanup empty files only
		const emptyClean = store.cleanup({ mode: 'empty' });
		assert.equal(emptyClean.deletedCount, 1);
		assert.equal(existsSync(join(tmp, f2.fileName)), false);
		assert.equal(existsSync(join(tmp, f1.fileName)), true);

		// 5. Cleanup files older than 7 days
		const oldTime = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
		utimesSync(join(tmp, f3.fileName), oldTime, oldTime);
		const oldClean = store.cleanup({ mode: 'olderThanDays', days: 7 });
		assert.equal(oldClean.deletedCount, 1);
		assert.equal(existsSync(join(tmp, f3.fileName)), false);

		// 6. Cleanup by explicit ID
		const idClean = store.cleanup({ mode: 'ids', ids: [f1.id] });
		assert.equal(idClean.deletedCount, 1);
		assert.equal(store.listFiles().totalCount, 1);

		// 7. Cleanup all remaining
		const allClean = store.cleanup({ mode: 'all' });
		assert.equal(allClean.deletedCount, 1);
		assert.equal(store.listFiles().totalCount, 0);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
});
