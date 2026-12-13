// #221: 종료 버튼(POST /api/sessions/:id/end)은 핸들러가 시작된 뒤 클라이언트가 끊겨도 끝까지 간다. 종료를 기록하거나, 실패하면 턴을 푼다.
// 실 소켓 + Data API 가짜. 끊긴 뒤 Vercel 에서 함수가 살아 있는지는 여기서 볼 수 없다: waitUntil 에 무엇을 넘기는지만 본다.
import { readFileSync } from 'node:fs';
import * as S from '@remath/shared';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';

const { waitUntil } = vi.hoisted(() => ({ waitUntil: vi.fn() }));
vi.mock('@vercel/functions', () => ({ waitUntil }));

const read = (p: string) => readFileSync(new URL(p, new URL('../../../', import.meta.url)), 'utf8');
const configWith = (env: Record<string, string> = {}) => loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1', ...env }, read);
const gabriel = S.ScenarioInput.parse(JSON.parse(read('db/seed/scenarios/gabriel.json')));
const T0 = '2026-10-28T03:00:00.123456+00:00';
const SID = '11111111-1111-4111-8111-111111111111', UID = '22222222-2222-4222-8222-222222222222', SC = '33333333-3333-4333-8333-333333333333';
const TEACHER = { cookie: 'remath_teacher=tok', 'x-remath-realm': 'teacher' };   // /end 는 본문이 없다: content-type 을 붙이면 400
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

interface FakeOpts {
  started?: boolean;
  /** record_turn 이 늦은 기록처럼 false 로 답하고 잡기는 그대로 둔다(0005). */
  record?: 'refused';
  /** 여기서 기다리면 그 Data API 호출이 멈춘다. */
  before?: (label: string, detail: unknown) => Promise<void> | void;
}
/** turn.test.ts 의 fakeDb 중 종료에 필요한 몫: 필터는 무시하고, claim_turn/record_turn/release_turn 은 turn_claim 토큰을 지킨다. */
function fakeDb(o: FakeOpts) {
  const calls: [string, unknown][] = [];
  const row = {
    id: SID, user_id: UID, scenario_id: SC, started_at: T0, ended_at: null as string | null, report: null as unknown, lang: 'ko', goal_reached: false, counts: {},
    progress: { mis: gabriel.internal.misconceptions.map(() => 0) }, turn_started_at: T0, turn_claim: null as string | null, user: { role: 'teacher', nickname: 'kim' },
    turns: [{ seq: 1, speaker: 'student', text: gabriel.translations.ko.greet, leverage: null, object: null, trigger: null, drawing: null, created_at: T0 }],
    scenario: { ...gabriel, slug: 'gabriel', compiled_prompt: null, scenario_translations: (['ko', 'en'] as const).map(lang => ({ lang, ...gabriel.translations[lang] })) },
  };
  const auth = { realm: 'teacher', expires_at: '2999-01-01T00:00:00Z', user: { id: UID, nickname: 'kim', role: 'teacher', pw_updated_at: T0, password_hash: 'h' } };
  let claimedAt = 0;
  const answer = (label: string, args: unknown): unknown => {
    const a = args as { p_token: string; p_timeout_ms: number; p_ended_at: string | null; p_report: unknown };
    const late = () => Date.now() - claimedAt > a.p_timeout_ms;
    switch (label) {
      case 'claim_turn':
        if (row.ended_at || (row.turn_claim && !late())) return false;
        row.turn_claim = a.p_token; claimedAt = Date.now();
        return true;
      case 'record_turn':
        if (o.record === 'refused' || row.turn_claim !== a.p_token || row.ended_at || late()) return false;
        Object.assign(row, { turn_claim: null, ended_at: a.p_ended_at, report: a.p_report });
        return true;
      case 'release_turn':
        if (row.turn_claim !== a.p_token) return false;
        row.turn_claim = null;
        return true;
      case 'select auth_sessions': return auth;
      case 'select sessions': return o.started === false ? null : structuredClone(row);
      default: return null;
    }
  };
  const call = (label: string, detail: unknown) => {
    const b = {
      select: (cols: string) => { detail = cols; return b; },
      order: () => b, eq: () => b, single: () => b, maybeSingle: () => b,
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => (async () => {
        await o.before?.(label, detail);
        calls.push([label, detail]);
        return { data: answer(label, detail), error: null };
      })().then(res, rej),
    };
    return b;
  };
  const db = { rpc: (name: string, args: unknown) => call(name, args), from: (table: string) => call(`select ${table}`, undefined) } as unknown as Db;
  return { db, row, count: (label: string) => calls.filter(c => c[0] === label).length, args: (label: string) => calls.find(c => c[0] === label)?.[1] as Record<string, unknown>, last: () => calls.at(-1)?.[0] };
}

/** 어느 Data API 호출에서 멈출지. 열기 전에는 닿은 호출이 모두 기다리고, 연 뒤에는 그냥 지나간다. */
function gate(stops: (label: string, detail: unknown) => boolean) {
  let arrive!: () => void, open!: () => void;
  const arrived = new Promise<void>(r => { arrive = r; }), opened = new Promise<void>(r => { open = r; });
  return { stops, arrived, open, wait: () => { arrive(); return opened; } };
}
const ownerRead = () => gate((label, cols) => label === 'select sessions' && cols === 'id, ended_at');   // 잡기 전
const contextRead = () => gate((label, cols) => label === 'select sessions' && String(cols).includes('progress'));   // 잡은 뒤
const recording = () => gate(label => label === 'record_turn');
const releasing = () => gate(label => label === 'release_turn');

const cleanups: (() => Promise<unknown>)[] = [];
async function serve(o: FakeOpts = {}, env?: Record<string, string>) {
  const fake = fakeDb(o), lines: { level: number }[] = [];
  const app = await buildApp({ db: fake.db, config: configWith(env) }, { logger: { level: 'info', stream: { write: (s: string) => { lines.push(JSON.parse(s)); } } } });
  cleanups.push(() => app.close());
  return { ...fake, app, errors: () => lines.filter(l => l.level >= 50), end: () => app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: TEACHER }) };
}

/** 실제로 listen 한 서버에 보내고 첫 gate 에 닿을 때까지 기다린다. drop() 은 클라이언트를 끊고 서버 쪽 소켓이 닫힐 때까지 기다린다. */
async function send(path: 'end' | 'turns', gates: ReturnType<typeof gate>[], o: FakeOpts = {}, env?: Record<string, string>) {
  const s = await serve({ ...o, before: (label, detail) => gates.find(g => g.stops(label, detail))?.wait() }, env);
  const socketClosed = new Promise<void>(r => s.app.server.on('connection', c => c.on('close', () => r())));
  const url = await s.app.listen({ port: 0, host: '127.0.0.1' });
  const ac = new AbortController();
  const body = path === 'turns' ? { headers: { ...TEACHER, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'END SESSION' }) } : { headers: TEACHER };
  const req = fetch(`${url}/api/sessions/${SID}/${path}`, { method: 'POST', ...body, signal: ac.signal }).catch(() => 'aborted');
  cleanups.unshift(async () => { ac.abort(); gates.forEach(g => g.open()); });
  await gates[0].arrived;
  return { ...s, drop: async () => { ac.abort(); expect(await req).toBe('aborted'); await socketClosed; } };
}

/** 지금까지 waitUntil 에 넘긴 단 하나의 promise. */
function handedOver() {
  expect(waitUntil).toHaveBeenCalledTimes(1);
  const promise = waitUntil.mock.calls[0][0] as Promise<unknown>, kept = { promise, settled: false }, settle = () => { kept.settled = true; };
  promise.then(settle, settle);
  return kept;
}

// 끊긴 요청의 응답·거부가 프로세스까지 새지 않는다: 이 파일의 모든 테스트 뒤에 본다.
const stray: unknown[] = [], onStray = (e: unknown) => { stray.push(e); };
beforeAll(() => { process.on('unhandledRejection', onStray); process.on('uncaughtException', onStray); });
afterAll(() => { process.off('unhandledRejection', onStray); process.off('uncaughtException', onStray); });
beforeEach(() => { waitUntil.mockClear(); });
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
  await sleep(20);
  expect(stray.splice(0)).toEqual([]);
});

describe('POST …/end hands its whole work to waitUntil (#221)', () => {
  it('once, before the ownership read answers; the promise settles only after the dropped end is recorded', async () => {
    const owner = ownerRead(), record = recording();
    const r = await send('end', [owner, record]);
    const kept = handedOver();
    await r.drop();
    owner.open();
    await record.arrived;
    await sleep(20);
    expect(kept.settled).toBe(false);
    expect(r.row.ended_at).toBeNull();
    record.open();
    await kept.promise;
    expect(r.count('record_turn')).toBe(1);
    expect(r.row.ended_at).toEqual(expect.any(String));
    expect(S.SessionReport.parse(r.row.report)).toEqual(r.row.report);
    expect(waitUntil).toHaveBeenCalledTimes(1);
  });

  it('a session that is not found is 404 as before, and the promise does not reject', async () => {
    const s = await serve({ started: false });
    const r = await s.end();
    expect(r.statusCode).toBe(404);
    expect(r.json().error.code).toBe('not_found');
    await expect(handedOver().promise).resolves.toBeUndefined();
  });

  it.each([
    { name: 'the record is refused', o: { record: 'refused' } as FakeOpts, env: undefined, hold: 0 },
    { name: 'the turn times out', o: {}, env: { TURN_TIMEOUT_MS: '60' }, hold: 120 },
  ])('a dropped end that fails ($name) releases the claim before the promise settles', async ({ o, env, hold }) => {
    const context = contextRead(), release = releasing();
    const r = await send('end', [context, release], o, env);
    const kept = handedOver();
    await r.drop();
    await sleep(hold);
    context.open();
    await release.arrived;
    await sleep(20);
    expect(kept.settled).toBe(false);
    expect(r.row.turn_claim).toBe(r.args('claim_turn').p_token);
    release.open();
    await expect(kept.promise).resolves.toBeUndefined();
    expect(r.row).toMatchObject({ turn_claim: null, ended_at: null, report: null });
    await sleep(20);
    expect(r.errors()).toEqual([]);
    expect((await r.end()).statusCode).not.toBe(409);
  });
});

describe('a dropped client does not stop the end button (#221)', () => {
  it.each([
    { name: 'before the claim', at: ownerRead },
    { name: 'while the claim is held', at: contextRead },
    { name: 'during the record', at: recording },
  ])('dropped $name: recorded once, and the next end is 409 session_ended', async ({ at }) => {
    const g = at();
    const r = await send('end', [g]);
    await r.drop();
    g.open();
    await vi.waitFor(() => expect(r.row.ended_at).toEqual(expect.any(String)));
    await sleep(20);
    expect(r.count('record_turn')).toBe(1);
    expect(r.count('release_turn')).toBe(0);
    expect(r.args('record_turn').p_ended_at).toBe(r.row.ended_at);
    expect(S.SessionReport.parse(r.row.report)).toEqual(r.args('record_turn').p_report);
    expect(r.row.turn_claim).toBeNull();
    expect(r.errors()).toEqual([]);
    const next = await r.end();
    expect(next.statusCode).toBe(409);
    expect(next.json().error.code).toBe('session_ended');
  });
});

describe('a dropped END SESSION message stays as decided in #178', () => {
  it('dropped while the claim is held: not recorded, the claim is released, and the session can be ended again', async () => {
    const context = contextRead();
    const r = await send('turns', [context]);
    await r.drop();
    context.open();
    await vi.waitFor(() => expect(r.last()).toBe('release_turn'));
    expect(r.count('record_turn')).toBe(0);
    expect(r.row).toMatchObject({ turn_claim: null, ended_at: null });
    expect((await r.end()).statusCode).toBe(200);
  });
});
