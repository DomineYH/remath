// #215: GET /api/attachments/:id (at the end) and POST /api/admin/attachments. Login before the body is read, the type from the bytes, 4 MB on this route only, private store, audit row without contents.
// The store and the Data API are fakes; no Blob store is called.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';
import { ATTACHMENT_ID, ATTACHMENT_MAX_BYTES } from '@remath/shared';
import { describe, expect, it, vi } from 'vitest';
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

/** PostgREST orders the rows of a function only by a column that is selected; no select is every column. */
const unknownOrder = (select: string, order: string[]) => order.find(c => select !== '*' && !select.split(',').map(x => x.trim()).includes(c));
const noColumn = (c: string) => ({ code: '42703', details: null, hint: null, message: `column scenarios_public.${c} does not exist` });

/** auth_sessions by token hash (token = its role), an audit_log that records inserts, and the rows teacher_scenarios gives the teacher. */
function fakeDb(lists: unknown[][] = []) {
  const audits: unknown[] = [], users = { admin: crypto.randomUUID(), teacher: crypto.randomUUID() };
  const rows = (['admin', 'teacher'] as const).map(role => ({ token_hash: sha256(role), realm: role, expires_at: new Date(Date.now() + 3600_000).toISOString(),
    user: { id: users[role], nickname: role, role, pw_updated_at: '2026-12-12T00:00:00.000Z', password_hash: 'x' } }));
  const rpc = (name: string, args: unknown) => {
    expect([name, args]).toEqual(['teacher_scenarios', { p_user_id: users.teacher }]);
    let cols = '*';
    const order: string[] = [];
    const b = { select: (c: string) => { cols = c; return b; }, order: (c: string) => { order.push(c); return b; },
      range: async (from: number) => { const bad = unknownOrder(cols, order); return bad ? { data: null, error: noColumn(bad) } : { data: lists.slice(from).map(brief_materials => ({ brief_materials })), error: null }; } };
    return b;
  };
  const db = { rpc, from: (table: string) => {
    if (table === 'audit_log') return { insert: async (e: unknown) => { audits.push(e); return { error: null }; } };
    if (table !== 'auth_sessions') throw new Error(`unexpected table ${table}`);
    return { select: () => ({ eq: (_c: string, hash: string) => ({ maybeSingle: async () => ({ data: rows.find(r => r.token_hash === hash) ?? null, error: null }) }) }) };
  } } as unknown as Db;
  return { db, audits, users };
}

async function setup(o: { store?: boolean; putFails?: string; get?: AttachmentStore['get']; lists?: unknown[][] } = {}) {
  const puts: { id: string; body: Buffer; type: string }[] = [], other: string[] = [], lines: Record<string, unknown>[] = [];
  const attachments: AttachmentStore = {
    async put(id, body, type) { puts.push({ id, body, type }); if (o.putFails) throw new Error(o.putFails); },
    async get(id) { other.push(`get ${id}`); return o.get ? o.get(id) : null; },
    async del() { other.push('del'); },
  };
  const stream = new Writable({ write(chunk, _e, cb) { for (const l of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(l)); cb(); } });
  const d = fakeDb(o.lists);
  const app = await buildApp({ db: d.db, config, ...o.store !== false && { attachments } }, { logger: { level: 'info', stream } });
  const post = (payload: Buffer | string | undefined, headers: Record<string, string> = OCTET, cookies: Record<string, string> = { remath_admin: 'admin' }) =>
    app.inject({ method: 'POST', url: URL_, payload, headers, cookies });
  const read = (id: string, who: 'admin' | 'teacher', headers: Record<string, string> = {}) =>
    app.inject({ method: 'GET', url: `/api/attachments/${id}`, headers: { 'x-remath-realm': who, ...headers }, cookies: { [`remath_${who}`]: who } });
  return { app, post, read, puts, other, lines, ...d };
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
  it('a failing store is 503 with one error line, which holds no store address, and no audit row', async () => {
    const t = await setup({ putFails: 'no answer from https://abc123.private.blob.vercel-storage.com/attachments/a.png today' });
    expect(answer(await t.post(PNG))).toEqual([503, 'storage_unavailable']);
    const errors = t.lines.filter(l => (l.level as number) >= 50);
    expect(errors.map(l => l.msg)).toEqual(['attachment upload failed: no answer from <store> today']);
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

// teacher_scenarios itself (published and assigned, active edition) is proved by db/migrations and public-view.test.ts: here its rows are given.
describe('GET /api/attachments/:id', () => {
  const FILE = '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.webp', BODY = bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ', MARK), ETAG = `"${FILE}"`;
  const item = (file = FILE) => ({ kind: 'image_file', section: 'problem', file, text: 'Two bars' });
  const link = { kind: 'image', section: 'problem', url: `https://example.org/${FILE}`, text: FILE };
  const stored: AttachmentStore['get'] = async () => ({ stream: new Blob([BODY]).stream() });
  const MISSING = { error: { code: 'not_found', message: 'attachment not found' } };
  const HEADERS = { 'content-type': 'image/webp', 'x-content-type-options': 'nosniff', 'cache-control': 'private, no-cache', etag: ETAG, 'content-disposition': `attachment; filename="${FILE}"` };
  const errors = (lines: Record<string, unknown>[]) => lines.filter(l => (l.level as number) >= 50).map(l => l.msg);

  it('a teacher gets the bytes of a file that one of their scenarios names, with the type of its id', async () => {
    const t = await setup({ get: stored, lists: [[link], [link, item()]] }), r = await t.read(FILE, 'teacher');
    expect(r.statusCode, r.body).toBe(200);
    expect(r.rawPayload.equals(BODY)).toBe(true);
    expect(r.headers).toMatchObject(HEADERS);
    expect(t.other).toEqual([`get ${FILE}`]);
    expect(JSON.stringify([r.headers, t.lines])).not.toMatch(/blob\.vercel-storage/);
  });
  it('the question about a teacher is one that the Data API answers: asked through the real client', async () => {
    const asked: string[] = [], row = { id: crypto.randomUUID(), name: 'Noah', brief_materials: [item()] };
    const session = { realm: 'teacher', expires_at: new Date(Date.now() + 3600_000).toISOString(), user: { id: crypto.randomUUID(), nickname: 't', role: 'teacher', pw_updated_at: '2026-12-12T00:00:00.000Z', password_hash: 'x' } };
    const db = createClient('https://example.supabase.co', 'k', { global: { fetch: async (input: RequestInfo | URL) => {
      const { pathname, searchParams: q } = new URL(String(input));
      if (pathname === '/rest/v1/auth_sessions') return Response.json([session]);
      asked.push(pathname);
      const select = q.get('select') ?? '*', bad = unknownOrder(select, (q.get('order') ?? '').split(',').filter(Boolean).map(o => o.split('.')[0]));
      if (bad) return Response.json(noColumn(bad), { status: 400 });
      return Response.json([row].slice(Number(q.get('offset') ?? 0)).map(r => select === '*' ? r : Object.fromEntries(Object.entries(r).filter(([k]) => select.split(',').includes(k)))));
    } } }) as Db;
    const app = await buildApp({ db, config, attachments: { async put() {}, get: stored, async del() {} } });
    const get = (id: string) => app.inject({ method: 'GET', url: `/api/attachments/${id}`, cookies: { remath_teacher: 'teacher' } });
    const r = await get(FILE);
    expect([r.statusCode, r.rawPayload.equals(BODY)], r.body).toEqual([200, true]);
    expect(answer(await get('f3a1c9d4-7b26-4c58-8e90-1a2b3c4d5e6f.png'))).toEqual([404, 'not_found']);
    expect([...new Set(asked)]).toEqual(['/rest/v1/rpc/teacher_scenarios']);
  });
  it.each([
    ['no scenario at all (a draft or unassigned one gives no row)', []],
    ['scenarios that name other files, or the id only in an address or a text', [[item('f3a1c9d4-7b26-4c58-8e90-1a2b3c4d5e6f.png')], [link]]],
    ['a scenario whose active edition does not name it', [[]]],
  ])('a teacher with %s gets the answer of a missing file, and the store is not asked', async (_, lists) => {
    const t = await setup({ get: stored, lists }), r = await t.read(FILE, 'teacher');
    expect([r.statusCode, r.json()]).toEqual([404, MISSING]);
    expect(t.other).toEqual([]);
    const cached = await t.read(FILE, 'teacher', { 'if-none-match': ETAG });
    expect([cached.statusCode, cached.json()]).toEqual([404, MISSING]);
  });
  it('no login is 401; two logins need the realm header, and the teacher header gets the teacher rule', async () => {
    const t = await setup({ get: stored }), get = (headers: Record<string, string>, cookies: Record<string, string>) => t.app.inject({ method: 'GET', url: `/api/attachments/${FILE}`, headers, cookies });
    const both = { remath_admin: 'admin', remath_teacher: 'teacher' };
    expect(answer(await get({}, {}))).toEqual([401, 'unauthorized']);
    expect(answer(await get({}, both))).toEqual([400, 'validation_failed']);
    expect(answer(await get({ 'x-remath-realm': 'teacher' }, both))).toEqual([404, 'not_found']);
    expect(t.other).toEqual([]);
    expect((await get({ 'x-remath-realm': 'admin' }, both)).statusCode).toBe(200);
  });
  it('a file that is not in the store is 404, without the headers of a file', async () => {
    const r = await (await setup()).read(FILE, 'admin');
    expect([r.statusCode, r.json()]).toEqual([404, MISSING]);
    expect(r.headers['content-type']).toContain('application/json');
    expect([r.headers.etag, r.headers['content-disposition']]).toEqual([undefined, undefined]);
  });
  it.each(['remath-20261031.sqlite', '..%2Fremath-20261031.sqlite', FILE.replace('.webp', '').toUpperCase() + '.webp', FILE.replace('.webp', '')])('%s is no file id: 404 and no store call', async id => {
    const t = await setup({ get: stored, lists: [[item(id)]] });
    for (const who of ['admin', 'teacher'] as const) { const r = await t.read(id, who); expect([r.statusCode, r.json()]).toEqual([404, MISSING]); }
    expect(t.other).toEqual([]);
  });
  it('the admin gets a file that no scenario names', async () => {
    const t = await setup({ get: stored, lists: [] }), r = await t.read(FILE, 'admin');
    expect([r.statusCode, r.rawPayload.equals(BODY)]).toEqual([200, true]);
  });
  it('a matching If-None-Match is 304 without a body or a store call', async () => {
    const t = await setup({ get: stored, lists: [[item()]] });
    for (const who of ['admin', 'teacher'] as const) {
      const r = await t.read(FILE, who, { 'if-none-match': ETAG });
      expect([r.statusCode, r.body, r.headers.etag, r.headers['cache-control']]).toEqual([304, '', ETAG, 'private, no-cache']);
    }
    expect(t.other).toEqual([]);
    expect((await t.read(FILE, 'admin', { 'if-none-match': '"other"' })).statusCode).toBe(200);
  });
  it('a failing store is 503 and one error line that holds no store address', async () => {
    const t = await setup({ get: async () => { throw new Error(`no answer from https://abc123.private.blob.vercel-storage.com/attachments/${FILE} today`); } }), r = await t.read(FILE, 'admin');
    expect(answer(r)).toEqual([503, 'storage_unavailable']);
    expect(errors(t.lines)).toEqual(['attachment read failed: no answer from <store> today']);
    expect(r.body).not.toContain('vercel-storage');
  });
  const BROKEN = `injected break at https://abc123.private.blob.vercel-storage.com/attachments/${FILE} now`;
  const streamed = (source: UnderlyingDefaultSource<Uint8Array>): AttachmentStore['get'] => async () => ({ stream: new ReadableStream<Uint8Array>(source) });
  const wait = (ms: number) => new Promise(ok => setTimeout(ok, ms));
  /** The server on a real socket. */
  async function listening(get: AttachmentStore['get']) {
    const t = await setup({ get }), base = await t.app.listen({ port: 0, host: '127.0.0.1' });
    return { ...t, base, fetchFile: (signal?: AbortSignal) => fetch(`${base}/api/attachments/${FILE}`, { headers: { cookie: 'remath_admin=admin' }, signal }) };
  }
  it.each<[string, UnderlyingDefaultSource<Uint8Array>]>([
    ['at once', { start(c) { c.error(new Error(BROKEN)); } }],
    ['after a while', { async pull() { await wait(20); throw new Error(BROKEN); } }],
    ['after an empty piece', { start(c) { c.enqueue(new Uint8Array()); }, async pull() { await wait(20); throw new Error(BROKEN); } }],
  ])('a store stream that breaks before its first byte (%s) is a 503 like a failing store, with nothing of the file', async (_, source) => {
    const t = await listening(streamed(source));
    try {
      const r = await t.fetchFile(), text = await r.text();
      expect([r.status, JSON.parse(text).error.code]).toEqual([503, 'storage_unavailable']);
      expect(r.headers.get('content-type')).toContain('application/json');
      expect(['etag', 'content-disposition', 'cache-control'].map(h => r.headers.get(h))).toEqual([null, null, null]);
      expect(errors(t.lines)).toEqual(['attachment read failed: injected break at <store> now']);
      expect(JSON.stringify([t.lines, text])).not.toContain('vercel-storage');
    } finally { await t.app.close(); }
  });
  it.each([0, 50])('a store stream that breaks %i ms after its first bytes ends the connection: the client never takes it for a whole file, and the log holds no store address', async ms => {
    let n = 0;
    const t = await listening(streamed({ async pull(c) { if (n++) { if (ms) await wait(ms); throw new Error(BROKEN); } c.enqueue(new Uint8Array(BODY)); } }));
    try {
      const r = await t.fetchFile();
      expect(r.status).toBe(200);
      await expect(r.blob()).rejects.toThrow();
    } finally { await t.app.close(); }
    expect(t.lines.filter(l => JSON.stringify(l).includes('injected break'))).toHaveLength(1);
    expect(JSON.stringify(t.lines)).not.toContain('vercel-storage');
  });
  it('an empty store stream is an empty file', async () => {
    const t = await listening(streamed({ start(c) { c.close(); } }));
    try {
      const r = await t.fetchFile();
      expect([r.status, (await r.blob()).size, errors(t.lines)]).toEqual([200, 0, []]);
    } finally { await t.app.close(); }
  });
  it.each(['while the store has not answered', 'before the first byte', 'after the first bytes'])('a client that goes away %s: the store stream is closed and the server goes on', async when => {
    const cancel = vi.fn(), gone = new AbortController(), asked = vi.fn();
    let answerStore = () => {};
    const source: UnderlyingDefaultSource<Uint8Array> = { start(c) { if (when === 'after the first bytes') c.enqueue(new Uint8Array(BODY)); }, cancel };
    const t = await listening(async id => {
      asked();
      if (when === 'while the store has not answered') await new Promise<void>(ok => { answerStore = ok; });
      return streamed(source)(id);
    });
    try {
      const r = t.fetchFile(gone.signal);
      if (when === 'after the first bytes') await (await r).body!.getReader().read(); else { r.catch(() => {}); await vi.waitFor(() => expect(asked).toHaveBeenCalled()); await wait(20); }
      gone.abort();
      await wait(50);
      answerStore();
      await vi.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1));
      expect((await fetch(`${t.base}/healthz`)).status).toBe(200);
      expect(errors(t.lines)).toEqual([]);
    } finally { await t.app.close(); }
  });
  it('without a store every file is missing', async () => {
    const t = await setup({ store: false }), r = await t.read(FILE, 'admin');
    expect([r.statusCode, r.json()]).toEqual([404, MISSING]);
  });
});
