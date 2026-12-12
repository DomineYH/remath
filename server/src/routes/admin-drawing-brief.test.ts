// #211: POST /api/admin/drawing/brief → { drawing }. One picture from the public text of one edition, for the wizard's Generate button.
// Nothing is stored; a failure is 200 { drawing: null } with one log line of fixed codes; no internal setting can reach the model (ADR-0003).
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { briefDrawingPrompt } from '@remath/prompts';
import { AdapterError, briefMessage, type CompleteRequest } from '@remath/shared/engine';
import { MOCK_BRIEF_DRAWINGS, MOCK_DRAWING, SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';
import type { ProvidersFor } from '../providers/types.ts';
import { seal } from '../vault.ts';

const ROOT = new URL('../../../', import.meta.url);
const SECRET = Buffer.alloc(32, 5).toString('base64');
const read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const config = (env: Record<string, string>) => loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', ...env }, read);
const mockConfig = config({ MOCK_LLM: '1' }), liveConfig = config({ MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET });
const ANT = 'sk-ant-api03-drawingKEYdrawingKEYdrawingKEY0000';
const PROBLEM = '피자 한 판을 똑같이 8조각으로 나누었습니다.\n3조각을 먹으면 얼마가 남을까요?', SOLUTION = '8-3=5니까 5/3이에요.';
const DRAWN = SEED_DRAWINGS.noah;

const DRAWING_ROW = { role: 'drawing', key_source: 'own', provider: 'anthropic', key_ciphertext: seal(ANT, SECRET), model: 'claude-d', effort: 'low' };

/** Answers auth_sessions and ai_settings only; every other read and every write is recorded in calls. */
function fakeDb(ai: unknown[] | Error) {
  const calls: string[] = [], later = new Date(Date.now() + 3600_000).toISOString();
  const users = { adm: { id: 'a', nickname: 'admin', role: 'admin' }, kim: { id: 'k', nickname: 'kim', role: 'teacher' } } as const;
  const from = (table: string) => {
    let op = 'select', hash = '';
    const run = async () => {
      calls.push(`${op} ${table}`);
      if (table === 'ai_settings') return ai instanceof Error ? { data: null, error: { code: 'XX000', message: ai.message } } : { data: structuredClone(ai), error: null };
      const who = Object.entries(users).find(([t]) => sha256(t) === hash);
      return { data: table === 'auth_sessions' && who ? { realm: who[1].role, expires_at: later, user: { ...who[1], pw_updated_at: later, password_hash: 'x' } } : null, error: null };
    };
    const b = {
      select: () => b, eq: (_c: string, v: string) => { hash = v; return b; }, maybeSingle: () => b, single: () => b,
      insert: () => { op = 'insert'; return b; }, upsert: () => { op = 'upsert'; return b; }, update: () => { op = 'update'; return b; }, delete: () => { op = 'delete'; return b; },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => run().then(ok, ko),
    };
    return b;
  };
  return { calls, db: { from, rpc: (fn: string) => { calls.push(`rpc ${fn}`); return Promise.resolve({ data: null, error: null }); } } as unknown as Db };
}

/** Records each request and answers with replies in turn (an Error is thrown; 'hang' waits for the abort). */
function fakeProviders(replies: (string | Error)[]) {
  const reqs: CompleteRequest[] = [];
  const providersFor: ProvidersFor = provider => ({ id: provider, listModels: async () => [], async *complete(req) {
    reqs.push(req);
    const r = replies[reqs.length - 1];
    if (r === 'hang') await new Promise((_, no) => req.signal!.addEventListener('abort', () => no(req.signal!.reason)));
    if (r instanceof Error) throw r;
    yield { type: 'delta', text: r }; yield { type: 'done', model: req.model, stopReason: 'end' };
  } });
  return { reqs, providersFor };
}

async function setup(o: { config?: typeof mockConfig; ai?: unknown[] | Error; replies?: (string | Error)[] } = {}) {
  let logs = '';
  const stream = new Writable({ write(chunk, _e, cb) { logs += chunk; cb(); } });
  const f = fakeDb(o.ai ?? [DRAWING_ROW]), p = fakeProviders(o.replies ?? []);
  const app = await buildApp({ db: f.db, config: o.config ?? liveConfig, providersFor: p.providersFor }, { logger: { level: 'info', stream } });
  const post = (payload: unknown, cookies: Record<string, string> = { remath_admin: 'adm' }) => app.inject({ method: 'POST', url: '/api/admin/drawing/brief', payload: payload as object, cookies });
  const lines = () => logs.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.level >= 40);
  return { post, reqs: p.reqs, calls: () => f.calls.filter(c => c !== 'select auth_sessions'), logs: () => logs,
    warns: () => lines().map(({ level: _l, time: _t, pid: _p, hostname: _h, reqId: _r, ...fields }) => fields) };
}
const body = (o: object = {}) => ({ kind: 'solution', lang: 'ko', problem: PROBLEM, student_solution: SOLUTION, ...o });

describe('who may ask, and for what', () => {
  it('no admin cookie → 401, a teacher login in the admin cookie → 403, before any data read', async () => {
    const s = await setup();
    const codes = [];
    for (const cookies of [{}, { remath_teacher: 'kim' }, { remath_admin: 'kim' }] as Record<string, string>[]) codes.push((await s.post(body(), cookies)).statusCode);
    expect(codes).toEqual([401, 401, 403]);
    expect([s.calls(), s.reqs]).toEqual([[], []]);
  });
  it.each([
    ['a blank problem', { kind: 'problem', problem: ' \n ' }], ['a solution picture without the problem', { problem: '' }], ['a solution picture without the solution', { student_solution: undefined }],
    ['a problem over 2000 characters', { kind: 'problem', problem: 'x'.repeat(2001) }], ['problem and solution over 2000 together', { problem: 'x'.repeat(1500), student_solution: 'y'.repeat(501) }],
    ['a note over 500 characters', { note: 'n'.repeat(501) }], ['another kind', { kind: 'situation' }], ['another language', { lang: 'fr' }], ['a previous picture that is no spec', { previous: { ...DRAWN, v: 2 } }],
  ])('%s → 400 and no call', async (_, o) => {
    const s = await setup(), r = await s.post(body(o));
    expect([r.statusCode, r.json().error.code]).toEqual([400, 'validation_failed']);
    expect(s.reqs).toEqual([]);
  });
  it('2000 characters and a 500-character note are accepted', async () => {
    const s = await setup({ replies: [JSON.stringify(DRAWN)] });
    expect((await s.post(body({ problem: 'x'.repeat(1500), student_solution: 'y'.repeat(500), note: 'n'.repeat(500), previous: DRAWN }))).json()).toEqual({ drawing: DRAWN });
  });
});

describe('MOCK_LLM=1', () => {
  it('answers the mock picture of the kind, another one with a note, never the preview one; ai_settings is not read and nothing is written', async () => {
    const s = await setup({ config: mockConfig });
    const draw = async (o: object) => (await s.post(body(o))).json().drawing;
    expect([await draw({ kind: 'problem' }), await draw({}), await draw({ kind: 'problem', note: '더 크게' })])
      .toEqual([MOCK_BRIEF_DRAWINGS.problem.first, MOCK_BRIEF_DRAWINGS.solution.first, MOCK_BRIEF_DRAWINGS.problem.revised]);
    expect(await draw({})).not.toEqual(MOCK_DRAWING);
    expect([s.calls(), s.reqs]).toEqual([[], []]);
  });
});

describe('MOCK_LLM=0: what the model receives (box 9)', () => {
  it.each(['ko', 'en'] as const)('%s: the brief prompt of the kind and the public text only, with the drawing role\'s model', async lang => {
    const s = await setup({ replies: [JSON.stringify(DRAWN), JSON.stringify(DRAWN)] });
    expect((await s.post(body({ kind: 'problem', lang }))).json()).toEqual({ drawing: DRAWN });
    expect((await s.post(body({ lang, note: '자를 빼 주세요', previous: DRAWN }))).json()).toEqual({ drawing: DRAWN });
    expect(s.reqs.map(r => [r.system, r.messages, r.model, r.effort])).toEqual([
      [briefDrawingPrompt('problem', lang, liveConfig.templates), [{ role: 'user', content: briefMessage({ kind: 'problem', problem: PROBLEM }) }], 'claude-d', 'low'],
      [briefDrawingPrompt('solution', lang, liveConfig.templates), [{ role: 'user', content: briefMessage({ kind: 'solution', problem: PROBLEM, student_solution: SOLUTION, note: '자를 빼 주세요', previous: DRAWN }) }], 'claude-d', 'low'],
    ]);
    expect(JSON.stringify(s.reqs[0].messages)).not.toContain('5/3');   // the problem picture never sees the child's solution
    expect(s.calls()).toEqual(['select ai_settings', 'select ai_settings']);
    expect(s.warns()).toEqual([]);
  });
  it('internal settings in the body are dropped: 200, and no marker reaches the model', async () => {
    const s = await setup({ replies: [JSON.stringify(DRAWN)] });
    const M = (k: string) => `MARKER_${k}`;
    const r = await s.post(body({ internal: { goal: M('goal'), baseline: M('baseline'), drawing: M('drawing') }, misconceptions: [{ kw: M('kw') }], goal: M('g'), description: M('description'),
      slug: M('slug'), compiled_prompt: { student: M('compiled') }, t1: M('t1'), aha: M('aha') }));
    expect([r.statusCode, r.json()]).toEqual([200, { drawing: DRAWN }]);
    expect(s.reqs).toHaveLength(1);
    expect(JSON.stringify(s.reqs[0])).not.toContain('MARKER_');
  });
});

describe('a failed generation is 200 { drawing: null } and one log line without any text', () => {
  const bad = JSON.stringify({ ...DRAWN, v: 2, leak: 'SENTINEL_REPLY' });
  it.each([
    ['the drawing role is not set up', { ai: [] }, { code: 'ai_not_configured' }],
    ['the settings cannot be read', { ai: new Error('SENTINEL_DB') }, { code: 'unexpected' }],
    ['the key cannot be opened', { ai: [{ ...DRAWING_ROW, key_ciphertext: seal(ANT, Buffer.alloc(32, 9).toString('base64')) }] }, { code: 'vault_decrypt_failed' }],
    ['the provider refuses', { replies: [new AdapterError('anthropic', 'provider_rejected', `401 ${ANT} SENTINEL_PROVIDER`, { status: 401, kind: 'authentication_error' })] },
      { provider: 'anthropic', code: 'provider_rejected', status: 401, kind_of_error: 'authentication_error' }],
    ['the spec is invalid twice', { replies: [bad, bad] }, { code: 'invalid_spec' }],
    ['something unexpected is thrown', { replies: [new Error(`${ANT} SENTINEL_THROWN`)] }, { code: 'unexpected' }],
    ['the time runs out', { replies: ['hang'], config: config({ MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET, TURN_TIMEOUT_MS: '30' }) }, { code: 'timeout' }],
  ])('%s', async (_, o, fields) => {
    const s = await setup(o), r = await s.post(body());
    expect([r.statusCode, r.json()]).toEqual([200, { drawing: null }]);
    expect(s.warns()).toEqual([{ role: 'drawing', kind: 'solution', lang: 'ko', ...fields, msg: 'brief drawing failed' }]);
    for (const secret of [ANT, PROBLEM.split('\n')[0], SOLUTION, 'SENTINEL_']) expect(s.logs(), secret).not.toContain(secret);
    expect(s.calls()).toEqual(['select ai_settings']);
  });
});
