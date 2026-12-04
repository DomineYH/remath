// 그림 미리보기 (#117) D1–D12: POST /api/admin/drawing/preview → { drawing: DrawingSpec | null }. 관리자만, 저장·감사 없음.
// MOCK_LLM=1 은 ai_settings 를 읽지 않고 시드 픽스처(또는 MOCK_DRAWING), MOCK_LLM=0 은 drawing 역할의 키·모델로 생성한다.
// 실패(미설정·공급자 오류·스펙 무효·예상 밖 오류)는 200 { drawing: null } 이고, 로그에는 역할·공급자·코드·상태·종류·오류 이름만 남는다.
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import { drawingPrompt } from '@remath/prompts';
import { AdapterError, type CompleteRequest } from '@remath/shared/engine';
import { MOCK_DRAWING, SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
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
const mockConfig = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' }, read);
const liveConfig = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET }, read);
const URL_ = '/api/admin/drawing/preview';
const DESC = '원 2개. 첫 원은 십자로 4등분하고 1조각 색칠, "1/4" 표기.';
const ANT = 'sk-ant-api03-drawingKEYdrawingKEYdrawingKEY0000';

type AiRow = { role: string; key_source: string; provider: string | null; key_ciphertext: string | null; model: string | null; effort: string | null };
const own = (role: string, provider: string, key: string, model: string | null, effort: string | null = null): AiRow =>
  ({ role, key_source: 'own', provider, key_ciphertext: seal(key, SECRET), model, effort });

/** auth_sessions 읽기와 ai_settings 읽기만 답하는 가짜 DB. 쓰기(insert·upsert·update·delete·rpc)는 calls 에 남는다. */
function fakeDb(ai: AiRow[], aiError = false) {
  const calls: string[] = [], later = new Date(Date.now() + 3600_000).toISOString();
  const users = { adm: { id: 'a', nickname: 'admin', role: 'admin' }, kim: { id: 'k', nickname: 'kim', role: 'teacher' } } as const;
  const from = (table: string) => {
    let op = 'select', hash = '';
    const run = async () => {
      calls.push(`${op} ${table}`);
      if (table === 'ai_settings') return aiError ? { data: null, error: { message: 'db down' } } : { data: structuredClone(ai), error: null };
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

/** 호출을 남기고 replies 를 차례로 답하는 가짜 공급자(Error 는 던진다). */
function fakeProviders(replies: (string | Error)[]) {
  const made: [string, string, unknown][] = [], reqs: CompleteRequest[] = [];
  const providersFor: ProvidersFor = (provider, key, o) => {
    made.push([provider, key, o.role]);
    return { id: provider, listModels: async () => [], async *complete(req) {
      reqs.push(req);
      const r = replies[reqs.length - 1];
      if (r instanceof Error) throw r;
      yield { type: 'delta', text: r }; yield { type: 'done', model: req.model, stopReason: 'end' };
    } };
  };
  return { made, reqs, providersFor };
}

async function setup(o: { live?: boolean; ai?: AiRow[]; providersFor?: ProvidersFor; aiError?: boolean } = {}) {
  let logs = '';
  const stream = new Writable({ write(chunk, _e, cb) { logs += chunk; cb(); } });
  const f = fakeDb(o.ai ?? [], o.aiError);
  const app = await buildApp({ db: f.db, config: o.live ? liveConfig : mockConfig, ...o.providersFor && { providersFor: o.providersFor } }, { logger: { level: 'info', stream } });
  const post = (payload: unknown, cookies: Record<string, string> = { remath_admin: 'adm' }) => app.inject({ method: 'POST', url: URL_, payload: payload as object, cookies });
  return { post, calls: f.calls, logs: () => logs, warns: () => logs.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.msg === 'drawing preview failed')
    .map(({ level: _l, time: _t, pid: _p, hostname: _h, reqId: _r, msg: _m, ...fields }) => fields) };
}
const ok = async (r: Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['post']>>) => { expect(r.statusCode).toBe(200); return r.json().drawing; };
const writes = (calls: string[]) => calls.filter(c => !c.startsWith('select'));

describe('D1–D2 guard and body', () => {
  it('D1 a teacher cookie and no cookie → 401 before any data read', async () => {
    const s = await setup();
    for (const cookies of [{ remath_teacher: 'kim' }, {}] as Record<string, string>[]) expect((await s.post({ description: DESC, lang: 'ko' }, cookies)).statusCode).toBe(401);
    expect(s.calls.filter(c => c !== 'select auth_sessions')).toEqual([]);
  });
  it('D2 a blank or too long description, a bad lang or a long slug → 400', async () => {
    const s = await setup();
    for (const body of [{ description: '  ', lang: 'ko' }, { description: 'x'.repeat(2001), lang: 'ko' }, { description: DESC, lang: 'fr' }, { lang: 'ko' },
      { description: DESC, lang: 'ko', slug: 's'.repeat(101) }]) {
      const r = await s.post(body);
      expect([r.statusCode, r.json().error.code], JSON.stringify(body)).toEqual([400, 'validation_failed']);
    }
  });
});

describe('D3 MOCK_LLM=1', () => {
  it('a seed slug answers its fixture, anything else MOCK_DRAWING; ai_settings is not read and nothing is written', async () => {
    const p = fakeProviders([]), s = await setup({ providersFor: p.providersFor });
    for (const slug of Object.keys(SEED_DRAWINGS) as (keyof typeof SEED_DRAWINGS)[]) expect(await ok(await s.post({ description: DESC, lang: 'ko', slug })), slug).toEqual(SEED_DRAWINGS[slug]);
    for (const slug of ['nobody', 'constructor', undefined]) expect(await ok(await s.post({ description: DESC, lang: 'en', slug })), String(slug)).toEqual(MOCK_DRAWING);
    expect(s.calls.filter(c => c !== 'select auth_sessions')).toEqual([]);
    expect(p.made).toEqual([]);
  });
});

describe('D4–D12 MOCK_LLM=0', () => {
  it('D4 no drawing row, no model or a ciphertext the vault cannot open → { drawing: null }, no provider call, one warn with the code', async () => {
    const bad = seal(ANT, Buffer.alloc(32, 9).toString('base64'));
    for (const [ai, code] of [
      [[own('student', 'anthropic', ANT, 'claude-s')], 'ai_not_configured'],
      [[own('drawing', 'anthropic', ANT, null)], 'ai_not_configured'],
      [[{ ...own('drawing', 'anthropic', ANT, 'claude-d'), key_ciphertext: bad }], 'vault_decrypt_failed'],
    ] as const) {
      const p = fakeProviders([]), s = await setup({ live: true, ai: [...ai], providersFor: p.providersFor });
      expect(await ok(await s.post({ description: DESC, lang: 'ko' }))).toBeNull();
      expect(p.made).toEqual([]);
      expect(s.warns()).toEqual([{ role: 'drawing', code }]);
      expect(writes(s.calls)).toEqual([]);
      expect(s.logs()).not.toContain(ANT);
    }
  });
  it('D5 a drawing role sharing the student key calls with the student provider and key and its own model and effort; the prompt follows lang', async () => {
    const p = fakeProviders([JSON.stringify(SEED_DRAWINGS.noah)]);
    const ai = [own('student', 'anthropic', ANT, 'claude-s', 'low'), { role: 'drawing', key_source: 'student', provider: null, key_ciphertext: null, model: 'claude-d', effort: 'high' }];
    const s = await setup({ live: true, ai, providersFor: p.providersFor });
    expect(await ok(await s.post({ description: DESC, lang: 'en', slug: 'gabriel' }))).toEqual(SEED_DRAWINGS.noah);
    expect(p.made).toEqual([['anthropic', ANT, 'drawing']]);
    expect(p.reqs).toHaveLength(1);
    expect(p.reqs[0]).toMatchObject({ system: drawingPrompt('en', liveConfig.templates), model: 'claude-d', effort: 'high', maxOutputTokens: 8192,
      messages: [{ role: 'user', content: `[DRAWING]\n${DESC}` }], context: { role: 'drawing', slug: 'gabriel' } });
    expect(p.reqs[0].signal).toBeInstanceOf(AbortSignal);
    expect(s.warns()).toEqual([]);
    expect(writes(s.calls)).toEqual([]);
  });
  it('D6 a provider error → { drawing: null }; the log has provider, code, status and kind, and neither the key, the provider text nor the description', async () => {
    const err = new AdapterError('anthropic', 'provider_rejected', `401 invalid x-api-key ${ANT} provider-said-this`, { status: 401, kind: 'authentication_error' });
    const p = fakeProviders([err]), s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor: p.providersFor });
    expect(await ok(await s.post({ description: DESC, lang: 'ko' }))).toBeNull();
    expect(s.warns()).toEqual([{ role: 'drawing', provider: 'anthropic', code: 'provider_rejected', status: 401, kind: 'authentication_error' }]);
    for (const secret of [ANT, 'provider-said-this', DESC, '1/4']) expect(s.logs()).not.toContain(secret);
  });
  it('D7 an invalid spec twice → { drawing: null } after two calls, warn invalid_spec without the reply', async () => {
    const bad = JSON.stringify({ v: 1, w: 50, h: 50, shapes: [{ kind: 'circle', cx: 1, cy: 1, r: 1, fill: 'secret-colour' }] });
    const p = fakeProviders([bad, bad]), s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor: p.providersFor });
    expect(await ok(await s.post({ description: DESC, lang: 'ko' }))).toBeNull();
    expect(p.reqs).toHaveLength(2);
    expect(s.warns()).toEqual([{ role: 'drawing', code: 'invalid_spec' }]);
    expect(s.logs()).not.toContain('secret-colour');
  });
  it('D8 a provider that throws a plain Error carrying the key, description, reply and provider text → { drawing: null }; the log has only the fixed code', async () => {
    const DESC_ = 'SENTINEL_DESCRIPTION', REPLY = 'SENTINEL_REPLY', TEXT = 'SENTINEL_PROVIDER_TEXT';
    const providersFor: ProvidersFor = (provider, key) => ({ id: provider, listModels: async () => [], async *complete(req) {
      yield { type: 'delta', text: REPLY };
      throw new Error([key, req.messages[0].content, REPLY, TEXT].join(' '));
    } });
    const s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor });
    const r = await s.post({ description: DESC_, lang: 'en' });
    expect([r.statusCode, r.json()]).toEqual([200, { drawing: null }]);
    expect(s.warns()).toEqual([{ role: 'drawing', code: 'unexpected' }]);
    for (const secret of [ANT, DESC_, REPLY, TEXT]) expect(s.logs() + r.body, secret).not.toContain(secret);
  });
  it('D9 a providersFor that throws while building the bot → { drawing: null }, one unexpected warn, no key or message in the log', async () => {
    const providersFor: ProvidersFor = (_provider, key) => { throw new RangeError(`bad key ${key} SENTINEL_BUILD_TEXT`); };
    const s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor });
    const r = await s.post({ description: DESC, lang: 'ko' });
    expect([r.statusCode, r.json()]).toEqual([200, { drawing: null }]);
    expect(s.warns()).toEqual([{ role: 'drawing', code: 'unexpected' }]);
    for (const secret of [ANT, 'SENTINEL_BUILD_TEXT', DESC]) expect(s.logs() + r.body, secret).not.toContain(secret);
  });
  it('D11 an identifier-shaped error name thrown while building the bot never reaches the log', async () => {
    const MARK = 'SYNTHETIC_KEY_MARKER';
    const providersFor: ProvidersFor = () => { throw Object.assign(new Error('construction failed'), { name: MARK }); };
    const s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor });
    const r = await s.post({ description: DESC, lang: 'en' });
    expect([r.statusCode, r.json()]).toEqual([200, { drawing: null }]);
    expect(s.warns()).toEqual([{ role: 'drawing', code: 'unexpected' }]);
    expect(s.logs() + r.body).not.toContain(MARK);
  });
  it('D12 an identifier-shaped error name thrown during generation never reaches the log', async () => {
    const MARK = 'SYNTHETIC_PROVIDER_MESSAGE_MARKER';
    const providersFor: ProvidersFor = provider => ({ id: provider, listModels: async () => [], async *complete() {
      yield { type: 'delta', text: '' };
      throw Object.assign(new Error('completion failed'), { name: MARK });
    } });
    const s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor });
    const r = await s.post({ description: DESC, lang: 'en' });
    expect([r.statusCode, r.json()]).toEqual([200, { drawing: null }]);
    expect(s.warns()).toEqual([{ role: 'drawing', code: 'unexpected' }]);
    expect(s.logs() + r.body).not.toContain(MARK);
  });
  it('D10 an ai_settings read error is still a 500, with no provider built', async () => {
    const p = fakeProviders([]), s = await setup({ live: true, ai: [own('drawing', 'anthropic', ANT, 'claude-d')], providersFor: p.providersFor, aiError: true });
    expect((await s.post({ description: DESC, lang: 'ko' })).statusCode).toBe(500);
    expect(p.made).toEqual([]);
    expect(s.warns()).toEqual([]);
  });
});
