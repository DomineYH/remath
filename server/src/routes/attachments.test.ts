// #215: POST /api/admin/attachments. Login before the body is read, the type from the bytes, 4 MB on this route only, private store, audit row without contents.
// The store and the Data API are fakes; no Blob store is called.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { ATTACHMENT_ID, ATTACHMENT_MAX_BYTES } from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import type { AttachmentStore } from '../attachments.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';

const ROOT = new URL('../../../', import.meta.url);
const config = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' }, p => readFileSync(new URL(p, ROOT), 'utf8'));
const URL_ = '/api/admin/attachments', OCTET = { 'content-type': 'application/octet-stream' };
const MARK = 'PICTURE-CONTENT-MARK';
const bytes = (...parts: (string | number[])[]) => Buffer.concat(parts.map(p => typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p)));
const PNG = bytes('\x89PNG\r\n\x1a\n', MARK);
const sized = (n: number) => { const b = Buffer.alloc(n); PNG.copy(b); return b; };

/** auth_sessions by token hash (token = its role) and an audit_log that records inserts. */
function fakeDb() {
  const audits: unknown[] = [], users = { admin: crypto.randomUUID(), teacher: crypto.randomUUID() };
  const rows = (['admin', 'teacher'] as const).map(role => ({ token_hash: sha256(role), realm: role, expires_at: new Date(Date.now() + 3600_000).toISOString(),
    user: { id: users[role], nickname: role, role, pw_updated_at: '2026-12-12T00:00:00.000Z', password_hash: 'x' } }));
  const db = { from: (table: string) => {
    if (table === 'audit_log') return { insert: async (e: unknown) => { audits.push(e); return { error: null }; } };
    if (table !== 'auth_sessions') throw new Error(`unexpected table ${table}`);
    return { select: () => ({ eq: (_c: string, hash: string) => ({ maybeSingle: async () => ({ data: rows.find(r => r.token_hash === hash) ?? null, error: null }) }) }) };
  } } as unknown as Db;
  return { db, audits, users };
}

async function setup(o: { store?: boolean; putFails?: boolean } = {}) {
  const puts: { id: string; body: Buffer; type: string }[] = [], other: string[] = [], lines: Record<string, unknown>[] = [];
  const attachments: AttachmentStore = {
    async put(id, body, type) { puts.push({ id, body, type }); if (o.putFails) throw new Error('injected put failure'); },
    async get() { other.push('get'); return null; },
    async del() { other.push('del'); },
  };
  const stream = new Writable({ write(chunk, _e, cb) { for (const l of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(l)); cb(); } });
  const d = fakeDb();
  const app = await buildApp({ db: d.db, config, ...o.store !== false && { attachments } }, { logger: { level: 'info', stream } });
  const post = (payload: Buffer | string | undefined, headers: Record<string, string> = OCTET, cookies: Record<string, string> = { remath_admin: 'admin' }) =>
    app.inject({ method: 'POST', url: URL_, payload, headers, cookies });
  return { app, post, puts, other, lines, ...d };
}
const answer = (r: { statusCode: number; json: () => { error: { code: string } } }) => [r.statusCode, r.json().error.code];

describe('who may upload', () => {
  it('no login is 401 before the body is parsed or measured', async () => {
    const t = await setup();
    expect(answer(await t.post('x', { 'content-type': 'text/plain' }, {}))).toEqual([401, 'unauthorized']);
    expect(answer(await t.post(sized(5 * 1024 * 1024), OCTET, {}))).toEqual([401, 'unauthorized']);
    expect(t.puts).toEqual([]);
  });
  it('a teacher login is 401, and a teacher token in the admin cookie is 403', async () => {
    const t = await setup();
    expect(answer(await t.post(PNG, OCTET, { remath_teacher: 'teacher' }))).toEqual([401, 'unauthorized']);
    expect(answer(await t.post(PNG, OCTET, { remath_admin: 'teacher' }))).toEqual([403, 'forbidden']);
    expect([t.puts, t.audits]).toEqual([[], []]);
  });
});

describe('an accepted picture', () => {
  it.each([
    ['png', 'image/png', PNG],
    ['jpg', 'image/jpeg', bytes([0xff, 0xd8, 0xff, 0xe0], MARK)],
    ['gif', 'image/gif', bytes('GIF89a', MARK)],
    ['webp', 'image/webp', bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ', MARK)],
  ])('.%s is stored once as %s and audited without its contents', async (ext, type, file) => {
    const t = await setup(), r = await t.post(file);
    expect(r.statusCode, r.body).toBe(201);
    const { id } = r.json();
    expect(r.json()).toEqual({ id });
    expect(id).toMatch(ATTACHMENT_ID);
    expect(id.endsWith(`.${ext}`)).toBe(true);
    expect(t.puts).toHaveLength(1);
    expect([t.puts[0].id, t.puts[0].type, t.puts[0].body.equals(file)]).toEqual([id, type, true]);
    expect(t.audits).toEqual([{ actor_id: t.users.admin, action: 'attachment.upload', target: id, meta: { content_type: type, size: file.length } }]);
    const written = JSON.stringify([t.audits, t.lines]);
    for (const secret of [MARK, file.toString('base64'), 'attachments/' + id, 'blob.vercel-storage.com']) expect(written).not.toContain(secret);
    expect(t.other).toEqual([]);
  });
  it('two uploads of one file get two ids', async () => {
    const t = await setup();
    expect((await t.post(PNG)).json().id).not.toBe((await t.post(PNG)).json().id);
  });
});

describe('refusals', () => {
  it.each([
    ['an SVG', bytes('<svg xmlns="http://www.w3.org/2000/svg"/>')],
    ['a PDF', bytes('%PDF-1.7 ...........')],
    ['a PNG signature at offset 1', bytes([0], '\x89PNG\r\n\x1a\n', MARK)],
    ['a WAVE file', bytes('RIFF....WAVEfmt ')],
  ])('%s is 415 attachment_type, whatever the client calls it', async (_name, file) => {
    const t = await setup();
    for (const headers of [OCTET, { ...OCTET, 'content-disposition': 'attachment; filename="a.png"', 'x-content-type': 'image/png' }])
      expect(answer(await t.post(file, headers))).toEqual([415, 'attachment_type']);
    expect([t.puts, t.audits]).toEqual([[], []]);
  });
  it('exactly 4 MB is accepted and one byte more is 413 attachment_too_large', async () => {
    const t = await setup();
    expect((await t.post(sized(ATTACHMENT_MAX_BYTES))).statusCode).toBe(201);
    expect(t.puts.map(p => p.body.length)).toEqual([4194304]);
    const r = await t.post(sized(ATTACHMENT_MAX_BYTES + 1));
    expect([r.statusCode, r.json()]).toEqual([413, { error: { code: 'attachment_too_large', message: 'the file is larger than 4 MB' } }]);
    expect([t.puts.length, t.audits.length]).toEqual([1, 1]);
  });
  it('over a real connection the client reads the 413, not a cut connection', async () => {
    const { app, puts } = await setup(), base = await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      for (let i = 0; i < 10; i++) {
        const r = await fetch(base + URL_, { method: 'POST', headers: { ...OCTET, cookie: 'remath_admin=admin' }, body: new Uint8Array(sized(ATTACHMENT_MAX_BYTES + 1)) });
        expect([r.status, (await r.json()).error.code]).toEqual([413, 'attachment_too_large']);
      }
    } finally { await app.close(); }
    expect(puts).toEqual([]);
  });
  it('an empty body, and a body that is not application/octet-stream, is 400', async () => {
    const t = await setup();
    expect(answer(await t.post(undefined, {}))).toEqual([400, 'validation_failed']);
    expect(answer(await t.post('', OCTET))).toEqual([400, 'validation_failed']);
    expect(answer(await t.post(JSON.stringify({ file: 'x' }), { 'content-type': 'application/json' }))).toEqual([400, 'validation_failed']);
    expect(answer(await t.post(PNG, { 'content-type': 'image/png' }))).toEqual([400, 'validation_failed']);
    expect([t.puts, t.audits]).toEqual([[], []]);
  });
});

describe('the store', () => {
  it('without a store the upload is 503 storage_unavailable and the server keeps answering', async () => {
    const t = await setup({ store: false });
    expect(answer(await t.post(PNG))).toEqual([503, 'storage_unavailable']);
    expect((await t.app.inject('/healthz')).statusCode).toBe(200);
    expect(t.audits).toEqual([]);
  });
  it('a failing store is 503 with one error line and no audit row', async () => {
    const t = await setup({ putFails: true });
    expect(answer(await t.post(PNG))).toEqual([503, 'storage_unavailable']);
    const errors = t.lines.filter(l => (l.level as number) >= 50);
    expect(errors.map(l => l.msg)).toEqual(['attachment upload failed: injected put failure']);
    expect(t.audits).toEqual([]);
  });
});

describe('other routes keep their parser and limit', () => {
  it('a JSON body over 1 MiB, and an octet-stream body, are still 400', async () => {
    const { app } = await setup();
    const big = await app.inject({ method: 'POST', url: '/api/auth/signup', payload: { nickname: 'haneul', password: 'a1'.repeat(600_000) } });
    expect([big.statusCode, big.json().error]).toEqual([400, { code: 'validation_failed', message: 'Request body is too large' }]);
    const binary = await app.inject({ method: 'POST', url: '/api/auth/login', payload: PNG, headers: OCTET });
    expect([binary.statusCode, binary.json().error]).toEqual([400, { code: 'validation_failed', message: expect.stringContaining('Unsupported Media Type') }]);
  });
});
