// Run against Vite. Use a fresh Chrome context without starting the camera.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL(process.argv[2] ?? 'http://127.0.0.1:5173/');
assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const page = await browser.newPage();
  await page.route(url.href, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
  await page.goto(url.href);
  await page.evaluate(async () => {
    const storage = await import('/src/nvram.ts');
    const check = (ok, message) => {
      if (!ok) throw new Error(message);
    };
    const name = 'sony-a7c2-storage';
    const record = { backup: new Uint8Array(storage.BACKUP_BYTES), updatedAt: 1, writeCount: 1 };
    record.backup[0] = 42;
    await storage.saveNvram(record);
    check((await storage.loadNvram())?.backup[0] === 42, 'Backup round trip');
    await storage.saveNvram({ ...record, backup: new Uint8Array(1) });
    check((await storage.loadNvram()) === null, 'Reject truncated backup');
    await storage.clearNvram();
    check((await storage.loadNvram()) === null, 'Clear backup');

    await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('photos', 'readwrite');
        tx.objectStore('photos').put([{ id: 'old', rating: 3, protected: true }], 'gallery_v1');
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
        db.close();
      };
    });
    await storage.stageCapture({ id: 'new' });
    const gallery = await storage.loadPhotos();
    const pending = await storage.loadPending();
    check(gallery.length === 1 && gallery[0].id === 'old', 'Legacy gallery excludes staged media');
    check(pending.length === 1 && pending[0].id === 'new', 'Recover staged capture');
    await storage.savePhotos([...pending, ...gallery]);
    check(!(await storage.loadPending()).length, 'Clear recovery marker');
    const migrated = await storage.loadPhotos();
    check(migrated.map((item) => item.id).join() === 'new,old', 'Preserve media order');
    check(migrated[1].protected && migrated[1].rating === 3, 'Migrate metadata');
    await storage.savePhotos([{ ...migrated[1], protected: false, rating: 0 }]);
    const updated = await storage.loadPhotos();
    check(
      updated.length === 1 && updated[0].id === 'old' && !updated[0].protected && updated[0].rating === 0,
      'Delete photo, remove protection and reset rating',
    );
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onblocked = () => reject(new Error('Storage connection still open'));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => resolve();
    });
  });
  console.log('Passed backup, migration, recovery, metadata and connection cleanup');
} finally {
  await browser.close();
}
