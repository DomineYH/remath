// #215: the mock upload refuses what the server refuses, with the same codes, and keeps the bytes in the browser's Storage.
import * as S from '@remath/shared';
import { expect, it } from 'vitest';
import { ADMIN_PW, describeMock, mockTarget, T0 } from '../seam.ts';
import { memoryStorage, seedDb, Store, STORAGE_KEY, type Storage } from './store.ts';

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0x00]);

async function setup(storage: Storage = memoryStorage()) {
  const t = mockTarget({ store: new Store(storage, () => seedDb(T0)) }), admin = t.api('admin');
  await admin.adminLogin({ nickname: 'admin', password: ADMIN_PW });
  const uploads = () => t.store.db.audit_log.filter(a => a.action === 'attachment.upload');
  return { t, admin, storage, uploads };
}

describeMock('#215 uploadAttachment', () => {
  it('keeps the bytes under the new id and writes the audit row', async () => {
    const { t, admin, storage, uploads } = await setup();
    const { id } = S.AttachmentUploaded.parse(await admin.uploadAttachment(new Blob([PNG], { type: 'text/plain' })));
    expect(id.endsWith('.png')).toBe(true);
    expect(Uint8Array.from(atob(storage.getItem(`remath.mock.file.${id}`)!), ch => ch.charCodeAt(0))).toEqual(PNG);
    expect(uploads().map(a => S.AuditEntry.parse(a))).toEqual([expect.objectContaining({ actor_id: (await admin.adminMe()).id, target: id, meta: { content_type: 'image/png', size: 10 } })]);
    expect(new Store(t.store.storage, () => seedDb(T0)).db.audit_log).toEqual(t.store.db.audit_log);   // saved, so a reload keeps it
  });
  it('refuses an SVG, a file over 4 MB and an empty file like the server', async () => {
    const { admin, uploads } = await setup();
    const big = new Uint8Array(S.ATTACHMENT_MAX_BYTES + 1); big.set(PNG);
    await expect(admin.uploadAttachment(new Blob(['<svg/>'], { type: 'image/png' }))).rejects.toMatchObject({ status: 415, code: 'attachment_type' });
    await expect(admin.uploadAttachment(new Blob([big]))).rejects.toMatchObject({ status: 413, code: 'attachment_too_large' });
    await expect(admin.uploadAttachment(new Blob([]))).rejects.toMatchObject({ status: 400, code: 'validation_failed' });
    expect(uploads()).toEqual([]);
  });
  it('a teacher may not upload', async () => {
    const { t, admin } = await setup();
    await admin.createUser({ nickname: 'Haneul', password: 'abcd1234' });
    const teacher = t.browser()('teacher');
    await teacher.login({ nickname: 'Haneul', password: 'abcd1234' });
    await expect(teacher.uploadAttachment(new Blob([PNG]))).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
  });
  it('a full browser storage refuses the file and leaves no key', async () => {
    const inner = memoryStorage(), removed: string[] = [];
    const { admin, uploads } = await setup({ ...inner,
      setItem: (k, v) => { if (k.startsWith('remath.mock.file.')) throw new Error('QuotaExceededError'); inner.setItem(k, v); },
      removeItem: k => { removed.push(k); inner.removeItem(k); } });
    await expect(admin.uploadAttachment(new Blob([PNG]))).rejects.toMatchObject({ status: 503, code: 'storage_unavailable' });
    expect(removed).toEqual([expect.stringMatching(/^remath\.mock\.file\..+\.png$/)]);
    expect(uploads()).toEqual([]);
  });
  it('a storage with room for the file but not for the mock database refuses the file and changes nothing', async () => {
    const inner = memoryStorage(), files = new Set<string>();
    let full = false;
    const { t, admin, storage, uploads } = await setup({ ...inner,
      setItem: (k, v) => { if (full && k === STORAGE_KEY) throw new Error('QuotaExceededError'); if (k !== STORAGE_KEY) files.add(k); inner.setItem(k, v); },
      removeItem: k => { files.delete(k); inner.removeItem(k); } });
    const db = structuredClone(t.store.db), saved = storage.getItem(STORAGE_KEY);
    full = true;
    await expect(admin.uploadAttachment(new Blob([PNG]))).rejects.toMatchObject({ status: 503, code: 'storage_unavailable' });
    expect([...files]).toEqual([]);
    expect(t.store.db).toEqual(db);
    expect(storage.getItem(STORAGE_KEY)).toBe(saved);
    full = false;
    await admin.createGroup({ name: 'g', member_ids: [], scenario_ids: [] });
    expect(uploads()).toEqual([]);
    expect(storage.getItem(STORAGE_KEY)).toContain('group.create');
    expect(storage.getItem(STORAGE_KEY)).not.toContain('attachment.upload');
  });
});
