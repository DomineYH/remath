// #215: after a save or a deletion succeeded, the uploaded files that no scenario names any more are deleted, behind the answer. Anything unclear keeps the file,
// and no failure here changes the answer. The Data API and the store are stubs; what is handed to waitUntil is awaited.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';
import { ScenarioInput, type BriefMaterial } from '@remath/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.ts';
import { dropUnused, type AttachmentStore } from '../attachments.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';

const { waitUntil } = vi.hoisted(() => ({ waitUntil: vi.fn() }));
vi.mock('@vercel/functions', () => ({ waitUntil }));
beforeEach(() => { waitUntil.mockReset(); });

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stub rows mirror untyped PostgREST JSON
type Row = Record<string, any>;
const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const config = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' }, read);
const NOAH = ScenarioInput.parse(JSON.parse(read('db/seed/scenarios/noah.json')));
const AT = '2026-12-13T00:00:00.000Z', A = crypto.randomUUID(), B = crypto.randomUUID();
const [F1, F2, F3] = ['png', 'gif', 'webp'].map(ext => `${crypto.randomUUID()}.${ext}`);
const pic = (file: string): BriefMaterial => ({ kind: 'image_file', section: 'problem', file, text: 'Two bars' });
/** A save body; a list left out is a body without that key. */
const body = (ko?: BriefMaterial[], en?: BriefMaterial[]): Row => {
  const edition = (lang: 'ko' | 'en', list?: BriefMaterial[]) => { const { brief_materials: _, ...t } = NOAH.translations[lang]; return { ...t, ...list && { brief_materials: list } }; };
  return { ...NOAH, translations: { ko: edition('ko', ko), en: edition('en', en) } };
};

interface Hooks { /** the answer to "does any row name this file?" */ uses?: (id: string) => unknown; del?: AttachmentStore['del']; deleted?: Row; lists?: () => unknown; store?: false }
async function setup(stored: Record<string, [BriefMaterial[], BriefMaterial[]]>, o: Hooks = {}) {
  const rows: Row[] = Object.entries(stored).flatMap(([scenario_id, [ko, en]]) => [{ scenario_id, lang: 'ko', ...NOAH.translations.ko, brief_materials: ko }, { scenario_id, lang: 'en', ...NOAH.translations.en, brief_materials: en }]);
  const audits: Row[] = [], dels: string[][] = [], lines: Row[] = [], asked: unknown[][] = [], steps: string[] = [];
  const admin = { id: crypto.randomUUID(), nickname: 'admin', role: 'admin', pw_updated_at: AT, password_hash: 'x' };
  const scenario = (id: string) => ({ id, slug: id, status: 'draft', compiled_prompt: null, created_at: AT, updated_at: AT, lang: NOAH.lang, student_prefix: '', mentor_prefix: '', grade: '', internal: NOAH.internal, classification: NOAH.classification,
    group_scenarios: [], sessions: [{ count: 0 }], test_sessions: [{ count: 0 }], scenario_translations: rows.filter(r => r.scenario_id === id).map(({ scenario_id: _, ...r }) => r) });
  const tables: Record<string, () => Row[]> = {
    auth_sessions: () => [{ token_hash: sha256('adm'), realm: 'admin', expires_at: new Date(Date.now() + 3600_000).toISOString(), user: admin }],
    scenarios: () => [...new Set(rows.map(r => r.scenario_id as string))].map(scenario), scenario_translations: () => rows,
  };
  const from = (table: string) => {
    if (table === 'audit_log') return { insert: async (e: Row) => { audits.push(e); steps.push(e.action); return { error: null }; } };
    let out = structuredClone(tables[table]()), one = false, answer: (() => unknown) | undefined;
    const call: unknown[] = [];
    if (table === 'scenario_translations') asked.push(call);
    const b = { select: () => b, maybeSingle: () => { one = true; return b; }, limit: (n: number) => { call.push('limit', n); out = out.slice(0, n); return b; },
      eq: (c: string, v: unknown) => { if (table === 'scenario_translations') { call.push('eq', c, v); answer = o.lists; } if (!c.includes('.')) out = out.filter(r => r[c] === v); return b; },
      contains: (c: string, v: string) => {
        const want = JSON.parse(v) as Row[], { file } = want[0];
        call.push('contains', c, want); steps.push(`ask ${file}`);
        if (o.uses) answer = () => o.uses!(file);
        out = out.filter(r => want.every(w => (r[c] as Row[]).some(m => Object.entries(w).every(([k, x]) => m[k] === x))));
        return b;
      },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve().then(() => answer?.() ?? { data: one ? out[0] ?? null : out, error: null }).then(ok, ko) };
    return b;
  };
  const rpc = async (name: string, a: Row) => {
    if (name === 'delete_scenario') {
      const data = o.deleted ?? { status: 'deleted', slug: a.p_id, test_session_count: 0 };
      if (data.status === 'deleted') rows.splice(0, rows.length, ...rows.filter(r => r.scenario_id !== a.p_id));
      return { data, error: null };
    }
    if (name !== 'save_scenario') throw new Error(`unexpected rpc ${name}`);
    for (const r of rows.filter(r => r.scenario_id === a.p_id)) Object.assign(r, structuredClone(a.p_input.translations[r.lang]));
    return { data: true, error: null };
  };
  const attachments: AttachmentStore = { async put() {}, async get() { return null; }, async del(ids) { dels.push(ids); steps.push('del'); await o.del?.(ids); } };
  const stream = new Writable({ write(chunk, _e, cb) { for (const l of String(chunk).split('\n').filter(Boolean)) lines.push(JSON.parse(l)); cb(); } });
  const app = await buildApp({ db: { from, rpc } as unknown as Db, config, ...o.store !== false && { attachments } }, { logger: { level: 'info', stream } });
  const req = (method: 'PUT' | 'DELETE', id: string, payload?: object) => app.inject({ method, url: `/api/admin/scenarios/${id}`, payload, cookies: { remath_admin: 'adm' } });
  return { app, admin, req, audits, dels, lines, asked, steps,
    /** Every promise handed to waitUntil resolves: it never rejects. */
    settled: () => Promise.all(waitUntil.mock.calls.map(([p]) => p)),
    dropped: () => audits.filter(a => a.action === 'attachment.delete'),
    errors: () => lines.filter(l => l.level >= 50).map(l => l.msg) };
}

describe('a save', () => {
  it('that replaces a file deletes the old one only, after the save, and records who, what and why', async () => {
    const t = await setup({ [A]: [[pic(F1)], []] });
    expect((await t.req('PUT', A, body([pic(F2)], []))).statusCode).toBe(200);
    await t.settled();
    expect(t.dels).toEqual([[F1]]);
    expect(t.steps).toEqual(['scenario.update', `ask ${F1}`, 'del', 'attachment.delete']);
    expect(t.dropped()).toEqual([{ actor_id: t.admin.id, action: 'attachment.delete', target: F1, meta: { scenario_id: A, cause: 'scenario.update' } }]);
  });
  it('asks for the exact file id, one match is enough, and never reads all lists', async () => {
    const t = await setup({ [A]: [[pic(F1), pic(F2)], []], [B]: [[pic(F3)], []] });
    await t.req('PUT', A, body([], []));
    await t.settled();
    expect(t.asked).toEqual([F1, F2].map(file => ['contains', 'brief_materials', [{ file }], 'limit', 1]));
    expect(t.dels).toEqual([[F1, F2]]);
  });
  it.each([
    ['the other edition of the same scenario', { [A]: [[pic(F1)], [pic(F1)]] }, body([], [pic(F1)])],
    ['another scenario', { [A]: [[pic(F1)], []], [B]: [[], [pic(F1)]] }, body([], [])],
  ] as const)('keeps a file that %s still names', async (_, stored, b) => {
    const t = await setup(stored as unknown as Parameters<typeof setup>[0]);
    expect((await t.req('PUT', A, b)).statusCode).toBe(200);
    await t.settled();
    expect([t.dels, t.dropped()]).toEqual([[], []]);
  });
  it('that is refused, or names no scenario, deletes nothing', async () => {
    const t = await setup({ [A]: [[pic(F1)], []] });
    expect((await t.req('PUT', A, body([{ ...pic(F2), text: ' ' }], []))).statusCode).toBe(400);
    expect((await t.req('PUT', crypto.randomUUID(), body([], []))).statusCode).toBe(404);
    expect(waitUntil).not.toHaveBeenCalled();
    expect(t.dels).toEqual([]);
  });
  it('without the list key of an edition leaves the files of that edition alone, also one that the other edition gave up', async () => {
    const t = await setup({ [A]: [[pic(F1), pic(F2)], [pic(F2), pic(F3)]] });
    expect((await t.req('PUT', A, body(undefined, []))).statusCode).toBe(200);
    await t.settled();
    expect(t.dels).toEqual([[F3]]);
  });
  it('that keeps its files, or moves one to the other edition, starts no clean-up and asks nothing', async () => {
    const t = await setup({ [A]: [[pic(F1)], []] });
    for (const b of [body([pic(F1)], []), body([], [pic(F1)])]) expect((await t.req('PUT', A, b)).statusCode).toBe(200);
    expect(waitUntil).not.toHaveBeenCalled();
    expect([t.asked, t.dels]).toEqual([[], []]);
  });
  it('answers without waiting for the store', async () => {
    const t = await setup({ [A]: [[pic(F1)], []] }, { del: () => new Promise(() => {}) });
    expect((await t.req('PUT', A, body([], []))).statusCode).toBe(200);
    await vi.waitFor(() => expect(t.dels).toEqual([[F1]]));
  });
});

it('an upload alone deletes nothing', async () => {
  const t = await setup({ [A]: [[pic(F1)], []] });
  const r = await t.app.inject({ method: 'POST', url: '/api/admin/attachments', payload: Buffer.from('GIF89a......'), headers: { 'content-type': 'application/octet-stream' }, cookies: { remath_admin: 'adm' } });
  expect([r.statusCode, t.dels, waitUntil.mock.calls]).toEqual([201, [], []]);
});

describe('a scenario deletion', () => {
  it('deletes the files of both editions that no other scenario names', async () => {
    const t = await setup({ [A]: [[pic(F1)], [pic(F2), pic(F3)]], [B]: [[pic(F2)], []] });
    expect((await t.req('DELETE', A)).statusCode).toBe(204);
    await t.settled();
    expect(t.dels).toEqual([[F1, F3]]);
    expect(t.dropped().map(a => [a.target, a.meta])).toEqual([F1, F3].map(f => [f, { scenario_id: A, cause: 'scenario.delete' }]));
  });
  it.each([[409, { status: 'blocked', teacher_session_count: 1, test_session_count: 0 }], [404, { status: 'not_found' }]])('answered %i deletes nothing', async (status, deleted) => {
    const t = await setup({ [A]: [[pic(F1)], []] }, { deleted });
    expect((await t.req('DELETE', A)).statusCode).toBe(status);
    expect([t.dels, waitUntil.mock.calls]).toEqual([[], []]);
  });
  it.each([
    ['an error', () => ({ data: null, error: { message: 'injected read failure' } })],
    ['a rejection', () => { throw new Error('injected read failure'); }],
    ['text instead of rows', () => ({ data: 'gateway error', error: null })],
    ['an object instead of rows', () => ({ data: { message: 'unexpected object' }, error: null })],
    ['no rows value', () => ({ data: null, error: null })],
    ['a list that holds no items', () => ({ data: [{ brief_materials: [null] }], error: null })],
    ['a row without a list', () => ({ data: [{ brief_materials: 'x' }], error: null })],
    ['one edition that can be read and one that cannot', () => ({ data: [{ brief_materials: [pic(F1)] }, { brief_materials: null }], error: null })],
  ])('still deletes the scenario when reading its lists first gives %s: one warning, no file is touched', async (_, lists) => {
    const t = await setup({ [A]: [[pic(F1)], []] }, { lists });
    expect((await t.req('DELETE', A)).statusCode).toBe(204);
    await t.settled();
    expect([t.steps, t.dels, t.lines.filter(l => l.level >= 40).map(l => l.level)]).toEqual([['scenario.delete'], [], [40]]);
  });
  it('of a scenario without files starts no clean-up', async () => {
    const t = await setup({ [A]: [[], []] });
    expect((await t.req('DELETE', A)).statusCode).toBe(204);
    expect(waitUntil).not.toHaveBeenCalled();
  });
});

describe('when the clean-up fails', () => {
  it('in the store, the save is still 200 and the deletion 204, with one error line and no deletion record', async () => {
    for (const [method, payload, status] of [['PUT', body([], []), 200], ['DELETE', undefined, 204]] as const) {
      const t = await setup({ [A]: [[pic(F1)], []] }, { del: async () => { throw new Error(`injected, see https://abc.private.blob.vercel-storage.com/attachments/${F1}`); } });
      expect((await t.req(method, A, payload)).statusCode).toBe(status);
      await t.settled();
      expect([t.dels, t.errors(), t.dropped()]).toEqual([[[F1]], ['attachment cleanup failed: injected, see <store>'], []]);
    }
  });
  it.each([['an error', () => ({ data: null, error: { message: 'injected read failure' } })], ['no answer', () => { throw new Error('injected read failure'); }], ['an answer that is not a list', () => ({ data: null, error: null })]])(
    'in the question whether a file is used (%s), that file is kept and the other one is still handled', async (_, broken) => {
      const t = await setup({ [A]: [[pic(F1), pic(F2)], []] }, { uses: id => id === F1 ? broken() : undefined });
      expect((await t.req('PUT', A, body([], []))).statusCode).toBe(200);
      await t.settled();
      expect([t.dels, t.dropped().map(a => a.target), t.errors().length]).toEqual([[[F2]], [F2], 1]);
      expect(t.errors()[0]).toMatch(/^attachment cleanup failed: /);
    });
  it('without a store nothing is asked or logged', async () => {
    const t = await setup({ [A]: [[pic(F1)], []] }, { store: false });
    expect((await t.req('PUT', A, body([], []))).statusCode).toBe(200);
    await t.settled();
    expect([t.asked, t.errors(), t.dropped()]).toEqual([[], [], []]);
  });
});

it('the question reaches the Data API as jsonb containment of the file id', async () => {
  const urls: URL[] = [], dels: string[][] = [], log = { error: vi.fn() };
  const db = createClient('https://example.supabase.co', 'k', { global: { fetch: async (url: RequestInfo | URL) => { urls.push(new URL(String(url))); return Response.json(urls.length === 1 ? [{ scenario_id: B }] : []); } } }) as Db;
  const attachments: AttachmentStore = { async put() {}, async get() { return null; }, async del(ids) { dels.push(ids); } };
  await dropUnused({ db, attachments }, log, { actor_id: A, scenario_id: A, cause: 'scenario.update' }, [F1, F2]);
  expect(urls.slice(0, 2).map(u => [u.pathname, u.searchParams.get('brief_materials'), u.searchParams.get('limit')])).toEqual([F1, F2].map(f => ['/rest/v1/scenario_translations', `cs.[{"file":"${f}"}]`, '1']));
  expect(dels).toEqual([[F2]]);
  expect(log.error).not.toHaveBeenCalled();
});
