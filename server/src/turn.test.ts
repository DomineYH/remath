// T-1 (d) SSE 프레임 왕복, F-22·F-24 claim_turn → record_turn 순서와 실패·끊김 정리, F-25 세션 시작 (Data API 가짜).
import { readFileSync } from 'node:fs';
import { TEMPLATES } from '@remath/prompts';
import * as S from '@remath/shared';
import { describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { sse } from '../../client/src/api/http.ts';
import { AdapterError, mockProvider, type CompleteRequest } from '@remath/shared/engine';
import { SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import type { Db } from './db.ts';
import { ApiFail } from './errors.ts';
import { providersFor } from './providers/index.ts';
import { fakeFetch, sseResponse, sseText } from './providers/testkit.ts';
import type { ProvidersFor } from './providers/types.ts';
import { frame, withTurn } from './turn.ts';
import { seal } from './vault.ts';

// Vercel 밖에서 waitUntil 은 아무것도 하지 않는다. 무엇을 넘기는지만 본다.
const { waitUntil } = vi.hoisted(() => ({ waitUntil: vi.fn() }));
vi.mock('@vercel/functions', () => ({ waitUntil }));

type AdminSseEvent = z.infer<typeof S.AdminSseEvent>;
const T0 = '2026-10-28T03:00:00.123456+00:00';
const report: z.infer<typeof S.SessionReport> = { total: 1, reached: true, verdict: 'clean', rows: [{ name: 'Eliciting', desc: 'd', count: 1, turns: [{ seq: 2, text: '줄\n바꿈 "따옴표"' }] }], summary: '요약\n둘째 줄' };
const teacherEvents: AdminSseEvent[] = [
  { type: 'classification', leverage: 'Eliciting', object: null },
  { type: 'student', text: '음…\n잘 모르겠어요.', final: true },
  { type: 'drawing', spec: SEED_DRAWINGS.gabriel },
  { type: 'trigger', trigger: 3 },
  { type: 'mentor', text: 'event: fake\ndata: {}\n\n', final: true },
  { type: 'done', ended: false, turns: [{ seq: 2, speaker: 'teacher', text: 'hi', leverage: 'Eliciting', object: null, trigger: null, drawing: null, created_at: T0 }] },
  { type: 'done', ended: true, report },
  { type: 'done', ended: true, report: null },
  { type: 'error', code: 'provider_unavailable', message: 'turn failed', retryable: true },
];
const stateEvent: AdminSseEvent = { type: 'state', mis: [2, 1], counts: { Eliciting: 3 }, goal_reached: false, last_trigger: 1 };

/** 프레임을 한 바이트씩 잘라 보내도 같은 이벤트가 나와야 한다(청크 경계가 프레임 중간에 걸린다). */
const response = (events: AdminSseEvent[]) => {
  const bytes = new TextEncoder().encode(events.map(frame).join(''));
  let i = 0;
  return new Response(new ReadableStream({ pull(c) { if (i < bytes.length) c.enqueue(bytes.slice(i, ++i)); else c.close(); } }));
};
const collect = async (it: AsyncIterable<unknown>) => { const out = []; for await (const x of it) out.push(x); return out; };

describe('TurnEvent → SSE frame round-trips through client sse() (T-1 d)', () => {
  it('teacher schema: every event comes back unchanged', async () => {
    expect(await collect(sse(Promise.resolve(response(teacherEvents)), S.SseEvent))).toEqual(teacherEvents);
  });
  it('admin schema: state comes back too', async () => {
    const events = [...teacherEvents.slice(0, 5), stateEvent, teacherEvents[5]];
    expect(await collect(sse(Promise.resolve(response(events)), S.AdminSseEvent))).toEqual(events);
  });
  it('a frame is exactly `event: <type>\\ndata: <json>\\n\\n`', () => {
    expect(frame({ type: 'trigger', trigger: 1 })).toBe('event: trigger\ndata: {"trigger":1}\n\n');
  });
});

// ---- claim_turn → record_turn (F-22·F-24), start_session (F-25) --------------------------------

const gabriel = S.ScenarioInput.parse(JSON.parse(readFileSync(new URL('../../db/seed/scenarios/gabriel.json', import.meta.url), 'utf8')));
type Call = [string, unknown?];
const SID = '11111111-1111-4111-8111-111111111111', UID = '22222222-2222-4222-8222-222222222222', SC = '33333333-3333-4333-8333-333333333333';
interface FakeOpts {
  claim?: boolean; teacherTurns?: number; startDup?: boolean; started?: boolean;
  /** claim_turn 이 커밋한 뒤 응답만 잃는다(결과 모름). */
  claimLost?: boolean;
  /** record_turn: before = 쓰기 전 오류, after = 커밋 뒤 응답만 잃음, fenced = 울타리에 막혀 false,
   *  inflight = 응답은 잃었는데 트랜잭션이 아직 진행 중 — 행 잠금 순서(inflightOrder)대로 release_turn 앞이나 뒤에 커밋을 시도한다. */
  record?: 'before' | 'after' | 'fenced' | 'inflight';
  inflightOrder?: 'release-first' | 'record-first';
  /** release_turn 의 결과를 모른다(쓰지 않고 응답 오류). */
  releaseLost?: boolean;
  /** 결과를 맞추는 읽기(select turn_claim …)가 실패한다. */
  readFails?: boolean;
  /** 호출마다 한 번: 여기서 기다리면 그 Data API 호출이 멈춘다(끼어들기 재현). */
  before?: (label: string, detail: unknown) => Promise<void> | void;
  /** ai_settings 행(실 모드). */
  ai?: AiRow[];
  /** ai_settings 읽기가 실패한다. */
  aiFails?: boolean;
}

/**
 * Data API 가짜: 서버가 쓰는 from()/rpc() 빌더만. 필터는 무시하고 표마다 정해진 한 행으로 답한다.
 * sessions 행은 start_session rpc 가 끝나야 보인다(started) — rpc 한 번 = 트랜잭션 하나.
 * claim_turn/record_turn/release_turn 은 0003 처럼 turn_claim 토큰을 지킨다. 호출 순서를 calls 에 남긴다.
 */
function fakeDb(o: FakeOpts = {}) {
  const calls: Call[] = [];
  let started = o.started ?? true;
  const turns: Record<string, unknown>[] = [{ seq: 1, speaker: 'student', text: gabriel.translations.ko.greet, leverage: null, object: null, trigger: null, drawing: null, created_at: T0 }];
  for (let i = 0; i < (o.teacherTurns ?? 0); i++) turns.push({ seq: turns.length + 1, speaker: 'teacher', text: 'hm', leverage: 'Other', object: null, trigger: null, drawing: null, created_at: T0 });
  const translations = (['ko', 'en'] as const).map(lang => ({ lang, ...gabriel.translations[lang] }));
  const row = {
    id: SID, user_id: UID, scenario_id: SC, started_at: T0, ended_at: null, report: null, lang: 'ko', goal_reached: false, counts: {},
    progress: { mis: gabriel.internal.misconceptions.map(() => 0) }, turn_started_at: T0, turn_claim: null as string | null,
    user: { role: 'teacher', nickname: 'kim' }, turns, scenario: { ...gabriel, slug: 'gabriel', compiled_prompt: null, scenario_translations: translations },
  };
  const auth = { realm: 'teacher', expires_at: '2999-01-01T00:00:00Z', user: { id: UID, nickname: 'kim', role: 'teacher', pw_updated_at: T0, password_hash: 'h' } };
  const lost = { data: null, error: { message: 'fetch failed' } };
  let claimedAt = 0;
  /** 0005 record_turn: 토큰·종료·잡은 뒤 p_timeout_ms 이내인지를 행 잠금 아래에서 보고 쓴다(늦으면 잡기는 그대로). */
  const commit = (a: Record<string, unknown>) => {
    if (row.turn_claim !== a.p_token || row.ended_at || Date.now() - claimedAt > (a.p_timeout_ms as number)) return false;
    turns.push(...(a.p_turns as Record<string, unknown>[]).map(t => ({ ...t, created_at: T1 })));
    Object.assign(row, { turn_claim: null, ended_at: a.p_ended_at, report: a.p_report, progress: a.p_progress });   // 0008 also writes progress
    return true;
  };
  let inflight: (() => boolean) | null = null;
  const answer = (label: string, args: unknown, open: boolean) => {
    const a = args as Record<string, unknown>;
    switch (label) {
      case 'claim_turn':
        // 0003 claim_turn: only an open session with no claim, or a claim older than p_timeout_ms (an orphan).
        if (o.claim === false || row.ended_at || (row.turn_claim && Date.now() - claimedAt <= (a.p_timeout_ms as number))) return { data: false, error: null };
        row.turn_claim = a.p_token as string; claimedAt = Date.now();
        return o.claimLost ? lost : { data: true, error: null };
      case 'record_turn': {
        if (o.record === 'before') return lost;
        if (o.record === 'inflight') { inflight = () => commit(a); return lost; }
        if (o.record === 'fenced') { row.turn_claim = 'taken-over'; return { data: false, error: null }; }
        const ok = commit(a);
        return o.record === 'after' ? lost : { data: ok, error: null };
      }
      case 'release_turn': {
        if (o.releaseLost) return lost;
        if (inflight && o.inflightOrder === 'record-first') { inflight(); inflight = null; }   // release 가 잠금을 기다린 사이 커밋
        const ok = row.turn_claim === a.p_token;
        if (ok) row.turn_claim = null;
        return { data: ok, error: null };
      }
      case 'select ai_settings': return o.aiFails ? lost : { data: structuredClone(o.ai ?? []), error: null };
      case 'teacher_scenarios': return { data: [{ id: SC }], error: null };
      case 'start_session':
        if (o.startDup) return { data: null, error: { code: '23505', message: 'duplicate key value violates unique constraint "sessions_one_active"' } };
        started = true; void args; return { data: SID, error: null };
      case 'select auth_sessions': return { data: auth, error: null };
      case 'select scenarios': return { data: { lang: 'ko', internal: gabriel.internal, scenario_translations: translations }, error: null };
      case 'select sessions':
        if (o.readFails && String(args).startsWith('turn_claim')) return lost;
        return { data: started && !(open && row.ended_at) ? structuredClone(row) : null, error: null };
      default: return { data: null, error: null };
    }
  };
  const call = (label: string, detail: unknown) => {
    let open = false;   // is('ended_at', null): 끝난 행은 보이지 않는다(진행 중 세션 조회). 다른 필터는 무시한다.
    const b = {
      select: (cols: string) => { if (label.startsWith('select ')) detail = cols; return b; },
      order: () => b, eq: () => b, is: (col: string, v: unknown) => { if (col === 'ended_at' && v === null) open = true; return b; }, not: () => b, single: () => b, maybeSingle: () => b,
      update: (v: unknown) => { label = label.replace('select', 'update'); detail = v; return b; },
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => (async () => {
        await o.before?.(label, detail);
        calls.push([label, detail]);
        return answer(label, detail, open);
      })().then(res, rej),
    };
    return b;
  };
  const db = { rpc: (name: string, args: unknown) => call(name, args), from: (table: string) => call(`select ${table}`, undefined) } as unknown as Db;
  /** 진행 중이던 record_turn 이 나중에 커밋을 시도한다(release 가 먼저 잠금을 잡았으면 토큰이 없어 실패해야 한다). */
  const lateCommit = () => { const ok = inflight?.() ?? null; inflight = null; return ok; };
  return { db, calls, row, turns, lateCommit };
}
const log = { error: () => {} } as never;
const opts = (db: Db, signal?: AbortSignal) => ({ db, log, maxTurns: 40, timeoutMs: 120_000, templates: TEMPLATES, now: () => new Date(T0), signal });
const session = { id: SID, ended_at: null };
const run = (db: Db, text: string, signal?: AbortSignal) => withTurn(opts(db, signal), session, text, collect);
const labels = (calls: Call[]) => calls.map(c => c[0]);
const T1 = '2026-10-28T03:00:01.5+00:00';

describe('withTurn: claim_turn → runTurn → record_turn once (F-22, F-24)', () => {
  it('claims, runs, records this turn with server seq in one record_turn, and needs no release', async () => {
    const { db, calls } = fakeDb();
    const events = await run(db, '그림을 설명해 줄래?') as AdminSseEvent[];
    expect(events.map(e => e.type)).toEqual(['classification', 'student', 'student', 'done']);
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'record_turn']);
    const rec = calls[2][1] as { p_turns: { seq: number; speaker: string }[]; p_ended_at: null };
    expect(rec.p_turns.map(t => [t.seq, t.speaker])).toEqual([[2, 'teacher'], [3, 'student']]);
    expect(rec.p_ended_at).toBeNull();
    expect((events[3] as { turns: unknown[] }).turns).toHaveLength(2);
  });

  it('student streams final:false then final:true over SSE; only the final text is recorded (ADR-0004)', async () => {
    const { db, calls } = fakeDb();
    const events = await run(db, '그림을 설명해 줄래?') as AdminSseEvent[];
    const said = events.filter(e => e.type === 'student');
    expect(said.map(e => e.final)).toEqual([false, true]);
    const rec = calls.find(c => c[0] === 'record_turn')![1] as { p_turns: { speaker: string; text: string }[] };
    expect(rec.p_turns.filter(t => t.speaker === 'student').map(t => t.text)).toEqual([said[1].text]);
  });

  it('claim, record and release carry the same fresh token', async () => {
    const { db, calls } = fakeDb({ record: 'before' });
    await run(db, '그림을 설명해 줄래?');
    const tokens = calls.filter(c => ['claim_turn', 'record_turn', 'release_turn'].includes(c[0])).map(c => (c[1] as { p_token: string }).p_token);
    expect(tokens).toHaveLength(3);
    expect(new Set(tokens).size).toBe(1);
    expect(tokens[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('a client that leaves while the context is read: no record_turn, the claim is released', async () => {
    const ac = new AbortController();
    const { db, calls } = fakeDb({ before: label => { if (label === 'select sessions') ac.abort(); } });
    await expect(run(db, '그림을 설명해 줄래?', ac.signal)).rejects.toMatchObject({ code: 'provider_unavailable' });
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'release_turn']);
  });

  it('a client already gone before the claim: nothing is claimed', async () => {
    const ac = new AbortController(); ac.abort();
    const { db, calls } = fakeDb();
    await expect(run(db, 'hi', ac.signal)).rejects.toMatchObject({ code: 'provider_unavailable' });
    expect(calls).toEqual([]);
  });

  it('events abandoned before the first pull still release the claim', async () => {
    const { db, calls } = fakeDb();
    expect(await withTurn(opts(db), session, 'hi', async () => 'not pulled')).toBe('not pulled');
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'release_turn']);
  });

  it('refuses before streaming: lost claim = 409 turn_in_progress, turn limit = 422 after releasing the claim', async () => {
    const busy = fakeDb({ claim: false });
    await expect(run(busy.db, 'hi')).rejects.toMatchObject({ code: 'turn_in_progress', details: { turn_started_at: T0 } });
    expect(labels(busy.calls)).toEqual(['claim_turn', 'select sessions']);

    const full = fakeDb({ teacherTurns: 40 });
    const e = await run(full.db, 'hi').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ApiFail);
    expect(e).toMatchObject({ code: 'turn_limit_reached', details: { turn_count: 40, turn_limit: 40 } });
    expect(labels(full.calls)).toEqual(['claim_turn', 'select sessions', 'release_turn']);
    expect((await run(fakeDb({ teacherTurns: 40 }).db, 'END SESSION')).at(-1)).toMatchObject({ type: 'done', ended: true });
  });
});

describe('withTurn: deadline from the claim, fenced record, unknown RPC outcomes (F-24, rev 3)', () => {
  const lastErr = (evs: unknown[]) => evs.at(-1) as { type: string; retryable?: boolean; message?: string };
  it('a context read that outlives TURN_TIMEOUT_MS (counted from the claim) is refused: no record, released', async () => {
    const { db, calls } = fakeDb({ before: label => label === 'select sessions' ? new Promise(r => setTimeout(r, 60)) : undefined });
    await expect(withTurn({ ...opts(db), timeoutMs: 30 }, session, 'hi', collect)).rejects.toMatchObject({ code: 'provider_unavailable', message: 'turn timed out' });
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'release_turn']);
  });
  it('a record fenced off by the DB (claim taken over or session ended): error, retryable; release by token finds no claim of ours', async () => {
    const { db, calls } = fakeDb({ record: 'fenced' });
    expect(lastErr(await run(db, '그림을 설명해 줄래?'))).toMatchObject({ type: 'error', retryable: true, message: 'turn expired' });
    expect(labels(calls).slice(-2)).toEqual(['record_turn', 'release_turn']);
  });
  it('record_turn carries TURN_TIMEOUT_MS so the DB refuses a late write (0005)', async () => {
    const { db, calls } = fakeDb();
    await withTurn({ ...opts(db), timeoutMs: 4321 }, session, 'hi', collect);
    expect(calls.find(c => c[0] === 'record_turn')![1]).toMatchObject({ p_timeout_ms: 4321 });
  });
  it('review probe: persistence (150 ms) outlives the deadline (100 ms) → the DB refuses, no teacher row, no done, same error as a timeout, released', async () => {
    const f = fakeDb({ before: label => label === 'record_turn' ? new Promise(r => setTimeout(r, 150)) : undefined });
    const evs = await withTurn({ ...opts(f.db), timeoutMs: 100 }, session, '그림을 설명해 줄래?', collect) as AdminSseEvent[];
    expect(evs.map(e => e.type)).not.toContain('done');
    expect(evs.at(-1)).toEqual({ type: 'error', code: 'provider_unavailable', message: 'turn timed out', retryable: true });
    expect(f.turns.filter(t => t.speaker === 'teacher')).toEqual([]);
    expect(labels(f.calls).slice(-2)).toEqual(['record_turn', 'release_turn']);
    expect(f.row.turn_claim).toBeNull();
  });
  it('claim_turn committed but its response was lost: the row shows our token, so the turn goes on and records once', async () => {
    const { db, calls } = fakeDb({ claimLost: true });
    expect((await run(db, '그림을 설명해 줄래?')).at(-1)).toMatchObject({ type: 'done', ended: false });
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'select sessions', 'record_turn']);
    expect(calls[1][1]).toBe('turn_claim');
  });
  it('claim_turn outcome unknown and the reconcile read fails: release by token, then fail', async () => {
    const { db, calls } = fakeDb({ claimLost: true, readFails: true });
    await expect(run(db, 'hi')).rejects.toMatchObject({ message: 'fetch failed' });
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'release_turn']);
  });
  it('record_turn committed but its response was lost: release says the claim is gone, the exact rows are there → done with them', async () => {
    const { db, calls } = fakeDb({ record: 'after' });
    const evs = await run(db, '그림을 설명해 줄래?');
    expect(evs.at(-1)).toMatchObject({ type: 'done', ended: false, turns: [
      expect.objectContaining({ seq: 2, speaker: 'teacher', text: '그림을 설명해 줄래?', created_at: T1 }), expect.objectContaining({ seq: 3, speaker: 'student' })] });
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'record_turn', 'release_turn', 'select sessions']);
  });
  it('END SESSION committed but its response was lost: done ended with the stored report', async () => {
    const { db } = fakeDb({ record: 'after' });
    expect((await run(db, 'END SESSION')).at(-1)).toMatchObject({ type: 'done', ended: true, report: expect.objectContaining({ verdict: expect.any(String) }) });
  });
  it('record_turn failed before writing: release clears our claim (true) → retryable error, no read', async () => {
    const { db, calls } = fakeDb({ record: 'before' });
    expect(lastErr(await run(db, '그림을 설명해 줄래?'))).toMatchObject({ type: 'error', retryable: true });
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'record_turn', 'release_turn']);
  });

  // ---- review REV 3 probes -----------------------------------------------------------------------
  it('probe 1a: record still in flight, release wins the row lock → retryable error, and the late commit is fenced off', async () => {
    const f = fakeDb({ record: 'inflight', inflightOrder: 'release-first' });
    expect(lastErr(await run(f.db, '그림을 설명해 줄래?'))).toMatchObject({ type: 'error', retryable: true });
    expect(f.lateCommit()).toBe(false);
    expect(f.turns.filter(t => t.speaker === 'teacher')).toEqual([]);
  });
  it('probe 1b: record still in flight, it wins the row lock → release=false, the exact rows are read → done, nothing to retry', async () => {
    const f = fakeDb({ record: 'inflight', inflightOrder: 'record-first' });
    expect((await run(f.db, '그림을 설명해 줄래?')).at(-1)).toMatchObject({ type: 'done', ended: false, turns: [expect.objectContaining({ seq: 2, speaker: 'teacher' }), expect.objectContaining({ seq: 3 })] });
    expect(f.turns.filter(t => t.speaker === 'teacher')).toHaveLength(1);
  });
  it('probe 2: record outcome unknown and release outcome unknown → no error and no done: the stream just ends', async () => {
    const { db } = fakeDb({ record: 'before', releaseLost: true });
    const evs = await run(db, '그림을 설명해 줄래?') as AdminSseEvent[];
    expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student']);
  });
  it('probe 2 for the claim: claim outcome unknown, not confirmed by the read, release unknown → no events at all', async () => {
    const { db, calls } = fakeDb({ claimLost: true, readFails: true, releaseLost: true });
    expect(await run(db, 'hi')).toEqual([]);
    expect(labels(calls)).toEqual(['claim_turn', 'select sessions', 'release_turn']);
  });
  it('probe 3: a later turn B lands before A reconciles → A\'s done holds only A\'s rows (seq0..seq0+n-1)', async () => {
    const f = fakeDb({ record: 'after', before: label => {
      if (label === 'release_turn') f.turns.push({ seq: 4, speaker: 'teacher', text: 'B', leverage: null, object: null, trigger: null, created_at: T1 }, { seq: 5, speaker: 'student', text: 'b', leverage: null, object: null, trigger: null, created_at: T1 });
    } });
    const done = (await run(f.db, '그림을 설명해 줄래?')).at(-1) as { type: string; turns: { seq: number }[] };
    expect(done.type).toBe('done');
    expect(done.turns.map(t => t.seq)).toEqual([2, 3]);
  });
  it('claim gone but the rows at seq0 are another holder\'s turn → not ours: retryable error', async () => {
    const f = fakeDb({ record: 'before', before: label => {
      if (label === 'release_turn') {
        f.row.turn_claim = 'someone-else';
        f.turns.push({ seq: 2, speaker: 'teacher', text: 'other tab', leverage: null, object: null, trigger: null, created_at: T1 }, { seq: 3, speaker: 'student', text: 's', leverage: null, object: null, trigger: null, created_at: T1 });
      }
    } });
    expect(lastErr(await run(f.db, '그림을 설명해 줄래?'))).toMatchObject({ type: 'error', retryable: true });
  });
});

// ---- HTTP: 끊김 감지 순서(실 소켓), 세션 시작 rpc --------------------------------------------------
const config = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' },
  p => readFileSync(new URL(p, new URL('../../', import.meta.url)), 'utf8'));
const TEACHER = { cookie: 'remath_teacher=tok', 'x-remath-realm': 'teacher', 'content-type': 'application/json' };
function gate() {
  let arrive!: () => void, release!: () => void;
  const arrived = new Promise<void>(r => { arrive = r; }), opened = new Promise<void>(r => { release = r; });
  return { arrived, release, wait: () => { arrive(); return opened; } };
}

/** 실제로 listen 한 서버에 fetch 로 턴을 보내고, pauseAt 호출에서 멈춘 사이 클라이언트가 끊는다. 서버 쪽 소켓이 닫힌 뒤 재개한다. */
async function dropDuring(pauseAt: (label: string, detail: unknown) => boolean) {
  const g = gate();
  let armed = true;
  const fake = fakeDb({ before: (label, detail) => { if (armed && pauseAt(label, detail)) { armed = false; return g.wait(); } } });
  const app = await buildApp({ db: fake.db, config });
  const socketClosed = new Promise<void>(r => app.server.on('connection', s => s.on('close', () => r())));
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  const ac = new AbortController();
  const req = fetch(`${url}/api/sessions/${SID}/turns`, { method: 'POST', headers: TEACHER, body: JSON.stringify({ text: '그림을 설명해 줄래?' }), signal: ac.signal }).catch(() => 'aborted');
  await g.arrived;
  ac.abort();
  expect(await req).toBe('aborted');
  await socketClosed;
  g.release();
  return { calls: fake.calls, close: () => app.close() };
}

describe('POST …/turns notices a dropped client before any awaited step (F-24)', () => {
  it('dropped during the context read: no record_turn, the claim is released', async () => {
    const r = await dropDuring((label, cols) => label === 'select sessions' && String(cols).includes('progress'));
    await vi.waitFor(() => expect(r.calls.at(-1)?.[0]).toBe('release_turn'));
    expect(labels(r.calls)).not.toContain('record_turn');
    await r.close();
  });
  it('dropped during the ownership read: the turn is never claimed', async () => {
    const r = await dropDuring((label, cols) => label === 'select sessions' && cols === 'id, ended_at');
    await vi.waitFor(() => expect(labels(r.calls)).toContain('select sessions'));
    await new Promise(res => setTimeout(res, 50));
    expect(labels(r.calls).filter(l => l !== 'select auth_sessions')).toEqual(['select sessions']);
    await r.close();
  });
});

describe('POST …/turns hands the turn to waitUntil (F-24 on Vercel: supportsCancellation ends the instance on a drop)', () => {
  it('the promise never rejects and settles only after the dropped turn released its claim', async () => {
    const read = gate(), release = gate();
    const fake = fakeDb({ before: (label, cols) => {
      if (label === 'select sessions' && String(cols).includes('progress')) return read.wait();
      if (label === 'release_turn') return release.wait();
    } });
    const app = await buildApp({ db: fake.db, config });
    const socketClosed = new Promise<void>(r => app.server.on('connection', s => s.on('close', () => r())));
    const url = await app.listen({ port: 0, host: '127.0.0.1' });
    waitUntil.mockClear();
    const ac = new AbortController();
    const req = fetch(`${url}/api/sessions/${SID}/turns`, { method: 'POST', headers: TEACHER, body: JSON.stringify({ text: '그림을 설명해 줄래?' }), signal: ac.signal }).catch(() => 'aborted');
    await read.arrived;
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const kept = waitUntil.mock.calls[0]![0] as Promise<unknown>;
    let settled = false;
    void kept.then(() => { settled = true; });
    ac.abort();
    expect(await req).toBe('aborted');
    await socketClosed;
    read.release();
    await release.arrived;   // 끊김 → withTurn 의 finally 가 release_turn 에 닿았다
    await new Promise(r => setTimeout(r, 20));
    expect(settled).toBe(false);
    release.release();
    await expect(kept).resolves.toBeUndefined();   // withTurn 은 'client disconnected' 로 던지지만 넘긴 promise 는 거부하지 않는다
    expect(labels(fake.calls).at(-1)).toBe('release_turn');
    expect(labels(fake.calls)).not.toContain('record_turn');
    await app.close();
  });
});

describe('POST /api/sessions starts through one start_session rpc (F-25, D-14)', () => {
  const start = async (o: FakeOpts) => {
    const fake = fakeDb(o), app = await buildApp({ db: fake.db, config });
    return { ...fake, app, post: () => app.inject({ method: 'POST', url: '/api/sessions', headers: TEACHER, payload: { scenario_id: SC } }) };
  };
  it('201 SessionDetail with the greeting; session and greeting are written by the rpc alone', async () => {
    const s = await start({ started: false });
    const r = await s.post();
    expect(r.statusCode).toBe(201);
    expect(r.json().turns).toEqual([expect.objectContaining({ seq: 1, speaker: 'student', text: gabriel.translations.ko.greet })]);
    const rpc = s.calls.find(c => c[0] === 'start_session')!;
    expect(rpc[1]).toEqual({ p_user_id: UID, p_scenario_id: SC, p_lang: 'ko', p_progress: { mis: [0, 0, 0] }, p_counts: {}, p_greet: gabriel.translations.ko.greet });
    expect(labels(s.calls).filter(l => /^(insert|update|delete) /.test(l) || l === 'start_session')).toEqual(['start_session']);
  });
  it('a restore or a turn while the start is in flight sees no session (no greeting-less window)', async () => {
    const g = gate();
    const s = await start({ started: false, before: label => label === 'start_session' ? g.wait() : undefined });
    const starting = s.post();
    await g.arrived;
    expect((await s.app.inject({ url: '/api/sessions/current', headers: TEACHER })).json()).toBeNull();
    expect((await s.app.inject({ method: 'POST', url: `/api/sessions/${SID}/turns`, headers: TEACHER, payload: { text: 'hi' } })).statusCode).toBe(404);
    g.release();
    expect((await starting).statusCode).toBe(201);
    expect(labels(s.calls)).not.toContain('claim_turn');
  });
  it('a second active start (unique violation inside the rpc) is 409 session_active with the active id', async () => {
    const s = await start({ startDup: true });
    const r = await s.post();
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({ code: 'session_active', details: { session_id: SID } });
  });
});

describe('POST …/end goes through the same claim → record_turn(token) fence (F-25)', () => {
  it('claims with a token and records the end with it; a fenced end is 502 provider_unavailable', async () => {
    const ok = fakeDb(), app = await buildApp({ db: ok.db, config });
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ verdict: expect.any(String) });
    const tok = (l: string) => (ok.calls.find(c => c[0] === l)![1] as { p_token: string }).p_token;
    expect(tok('record_turn')).toBe(tok('claim_turn'));
    expect((ok.calls.find(c => c[0] === 'record_turn')![1] as { p_turns: unknown[] }).p_turns).toEqual([]);

    const fenced = fakeDb({ record: 'fenced' }), app2 = await buildApp({ db: fenced.db, config });
    const f = await app2.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
    expect(f.statusCode).toBe(502);
    expect(f.json().error.code).toBe('provider_unavailable');   // the turn error's code, passed through (#178: the remaining failure path)

    const unknown = fakeDb({ record: 'before', releaseLost: true }), app3 = await buildApp({ db: unknown.db, config });
    const u = await app3.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
    expect(u.statusCode).toBe(502);   // no invented report; the screen's end() refetches in finally
    expect(u.json().error.message).toMatch(/unknown/);
  });
});

describe('unknown outcome over HTTP: the SSE ends with no terminal event (client then GETs the session, ChatScreen syncDropped)', () => {
  it('200 text/event-stream; the client sse() sees the turn events but neither done nor error', async () => {
    const f = fakeDb({ record: 'before', releaseLost: true }), app = await buildApp({ db: f.db, config });
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/turns`, headers: TEACHER, payload: { text: '그림을 설명해 줄래?' } });
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toMatch(/^text\/event-stream/);
    const evs = await collect(sse(Promise.resolve(new Response(r.body)), S.SseEvent)) as AdminSseEvent[];
    expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'student']);
  });
});

// ---- 실 모드(#57): ai_settings → 복호 → providersFor → Bots, 오류 매핑(Q3·Q4·Q7·Q18·Q19·Q21) --------------------
interface AiRow { role: string; key_source: string; provider: string | null; key_ciphertext: string | null; model: string | null; effort: string | null }
const SECRET = Buffer.alloc(32, 7).toString('base64');
const own = (role: string, provider: string, key: string, model: string, effort: string | null = null): AiRow =>
  ({ role, key_source: 'own', provider, key_ciphertext: seal(key, SECRET), model, effort });
/**
 * 학생 openai 자기 키, 분석 anthropic 자기 키, 멘토는 학생 키를 쓴다(행에는 provider·암호문이 없다: 출처 행에서 읽어야 한다).
 * 그림(drawing) 행은 시드 직후처럼 미설정이다: 턴은 세 역할만 풀어야 하므로 이 행이 있어도 턴은 실패하지 않는다(#117).
 */
const AI: AiRow[] = [own('student', 'openai', 'sk-student-1', 'gpt-s', 'low'), own('analysis', 'anthropic', 'sk-ant-2', 'claude-a'),
  { role: 'mentor', key_source: 'student', provider: null, key_ciphertext: null, model: 'gpt-m', effort: 'high' },
  { role: 'drawing', key_source: 'own', provider: null, key_ciphertext: null, model: null, effort: null }];
/** 가짜 providersFor: 호출마다 (역할·공급자·키·모델·effort)를 남기고, fail 이 있으면 던지고, 없으면 mockProvider 로 답한다. */
function fakeProviders(fail?: (provider: string, signal?: AbortSignal) => Promise<never>) {
  const called: { role?: string; provider: string; key: string; model: string; effort: string | null }[] = [];
  const providersFor: ProvidersFor = (provider, key, { role }) => ({
    id: provider, listModels: async () => [],
    async *complete(req) {
      called.push({ role, provider, key, model: req.model, effort: req.effort ?? null });
      if (fail) await fail(provider, req.signal);
      yield* mockProvider.complete(req);
    },
  });
  return { called, providersFor };
}
const lines: unknown[][] = [];
const liveLog = { error: (...a: unknown[]) => lines.push(a), warn: (...a: unknown[]) => lines.push(a), info: (...a: unknown[]) => lines.push(a) } as never;
const live = (db: Db, p: ReturnType<typeof fakeProviders>) => ({ ...opts(db), log: liveLog, live: { providersFor: p.providersFor, secret: SECRET } });

describe('withTurn live mode (MOCK_LLM=0): Bots from ai_settings, read once per turn', () => {
  it('each role calls with its row\'s model and effort; the mentor sharing the student key calls with the student provider and key', async () => {
    const p = fakeProviders();
    const a = fakeDb({ ai: AI }), b = fakeDb({ ai: AI });
    expect((await withTurn(live(a.db, p), session, '그림을 설명해 줄래?', collect)).at(-1)).toMatchObject({ type: 'done', ended: false });
    expect((await withTurn(live(b.db, p), session, '힌트 좀 줄래?', collect)).at(-1)).toMatchObject({ type: 'done', ended: false });
    expect(labels(a.calls).filter(l => l === 'select ai_settings')).toHaveLength(1);
    expect(p.called).toEqual(expect.arrayContaining([
      { role: 'student', provider: 'openai', key: 'sk-student-1', model: 'gpt-s', effort: 'low' },
      { role: 'analysis', provider: 'anthropic', key: 'sk-ant-2', model: 'claude-a', effort: null },
      { role: 'mentor', provider: 'openai', key: 'sk-student-1', model: 'gpt-m', effort: 'high' },
    ]));
    expect(new Set(p.called.map(c => c.role))).toEqual(new Set(['student', 'analysis', 'mentor']));
  });
  const notConfigured = { type: 'error', code: 'provider_unavailable', message: 'ai not configured', retryable: false };
  it('a role whose key row has no ciphertext → ai not configured (not retryable): no provider call, no turns recorded, claim released', async () => {
    const p = fakeProviders(), f = fakeDb({ ai: [AI[0], AI[1], { ...AI[0], role: 'mentor', key_ciphertext: null }] });
    expect(await withTurn(live(f.db, p), session, '그림을 설명해 줄래?', collect)).toEqual([notConfigured]);
    expect(p.called).toEqual([]);
    expect(labels(f.calls)).toEqual(['claim_turn', 'select sessions', 'select ai_settings', 'release_turn']);
    expect(f.turns.filter(t => t.speaker === 'teacher')).toEqual([]);
    expect(f.row.turn_claim).toBeNull();
  });
  it('a ciphertext the vault cannot open → ai not configured, logged as vault_decrypt_failed (no key, no ciphertext in the log)', async () => {
    lines.length = 0;
    const bad = seal('sk-ant-2', Buffer.alloc(32, 9).toString('base64'));
    const p = fakeProviders(), f = fakeDb({ ai: [AI[0], { ...AI[1], key_ciphertext: bad }, AI[2]] });
    expect(await withTurn(live(f.db, p), session, '그림을 설명해 줄래?', collect)).toEqual([notConfigured]);
    expect(labels(f.calls)).not.toContain('record_turn');
    const logged = JSON.stringify(lines);
    expect(logged).toContain('vault_decrypt_failed');
    expect(logged).not.toContain('sk-');
    expect(logged).not.toContain(bad);
  });
  const failWith = (status: number) => fakeProviders(async provider => {
    throw new AdapterError(provider as never, status >= 500 ? 'provider_unavailable' : 'provider_rejected', `${status} Incorrect API key provided: sk-stu****ent1`, { status, retryable: status >= 500 });
  });
  it('adapter 401 → provider_rejected, not retryable; the provider message (masked key) is not sent or logged', async () => {
    lines.length = 0;
    const f = fakeDb({ ai: AI });
    const evs = await withTurn(live(f.db, failWith(401)), session, '그림을 설명해 줄래?', collect);
    expect(evs).toEqual([{ type: 'error', code: 'provider_rejected', message: 'provider rejected the request', retryable: false }]);
    expect(labels(f.calls)).not.toContain('record_turn');
    expect(f.row.turn_claim).toBeNull();
    expect(JSON.stringify(lines)).not.toMatch(/Incorrect|sk-/);
  });
  it('adapter billing/quota exhaustion (429 insufficient_quota) → provider_rejected, not retryable; turn failed logs kind, not the message (#89)', async () => {
    lines.length = 0;
    const p = fakeProviders(async provider => {
      throw new AdapterError(provider as never, 'provider_rejected', '429 You exceeded your current quota, sk-stu****ent1', { status: 429, retryable: false, kind: 'insufficient_quota' });
    });
    const f = fakeDb({ ai: AI });
    expect(await withTurn(live(f.db, p), session, '그림을 설명해 줄래?', collect))
      .toEqual([{ type: 'error', code: 'provider_rejected', message: 'provider rejected the request', retryable: false }]);
    expect(labels(f.calls)).not.toContain('record_turn');
    const failed = lines.filter(a => a[1] === 'turn failed');
    expect(failed).toHaveLength(1);
    expect(failed[0]![0]).toEqual({ provider: expect.any(String), code: 'provider_rejected', status: 429, kind: 'insufficient_quota' });
    expect(JSON.stringify(lines)).not.toMatch(/exceeded|sk-/);
  });
  it('adapter 500 → provider_unavailable, retryable; nothing recorded', async () => {
    const f = fakeDb({ ai: AI });
    expect(await withTurn(live(f.db, failWith(500)), session, '그림을 설명해 줄래?', collect))
      .toEqual([{ type: 'error', code: 'provider_unavailable', message: 'turn failed', retryable: true }]);
    expect(labels(f.calls)).not.toContain('record_turn');
  });
  it('a request error inside a 200 stream (real adapter) → provider_rejected, not retryable (Q7)', async () => {
    const midRejected = {
      openai: sseText(`event: error
data: {"type":"error","sequence_number":1,"code":"invalid_api_key","message":"Incorrect API key provided: sk-stu****ent1","param":null}`),
      anthropic: sseText(`event: error
data: {"type":"error","error":{"type":"authentication_error","message":"invalid x-api-key"}}`),
      gemini: sseText(`data: {"error":{"code":403,"message":"denied","status":"PERMISSION_DENIED"}}`),
    };
    const real: ProvidersFor = (provider, key, o) => providersFor(provider, key, { ...o, fetch: fakeFetch(() => sseResponse(midRejected[provider])).fetch } as typeof o);
    const f = fakeDb({ ai: AI });
    expect(await withTurn({ ...live(f.db, fakeProviders()), live: { providersFor: real, secret: SECRET } }, session, '그림을 설명해 줄래?', collect))
      .toEqual([{ type: 'error', code: 'provider_rejected', message: 'provider rejected the request', retryable: false }]);
    expect(labels(f.calls)).not.toContain('record_turn');
  });
  it('the turn deadline hit inside a provider call → turn timed out, retryable (detected from our signal, not the error name)', async () => {
    const p = fakeProviders((provider, signal) => new Promise((_, rej) => signal!.addEventListener('abort', () =>
      rej(new AdapterError(provider as never, 'provider_unavailable', 'aborted', { retryable: false })))));
    const f = fakeDb({ ai: AI });
    expect(await withTurn({ ...live(f.db, p), timeoutMs: 30 }, session, '그림을 설명해 줄래?', collect))
      .toEqual([{ type: 'error', code: 'provider_unavailable', message: 'turn timed out', retryable: true }]);
    expect(f.row.turn_claim).toBeNull();
  });
  it('mock mode never reads ai_settings', async () => {
    const { db, calls } = fakeDb({ ai: AI });
    await run(db, '그림을 설명해 줄래?');
    expect(labels(calls)).not.toContain('select ai_settings');
  });
});

describe('POST …/turns with MOCK_LLM=0 takes the injected providersFor and the vault secret from config', () => {
  it('a turn over HTTP calls the real-provider factory for each role it needs', async () => {
    const liveConfig = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET },
      p => readFileSync(new URL(p, new URL('../../', import.meta.url)), 'utf8'));
    const p = fakeProviders(), f = fakeDb({ ai: AI }), app = await buildApp({ db: f.db, config: liveConfig, providersFor: p.providersFor });
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/turns`, headers: TEACHER, payload: { text: '그림을 설명해 줄래?' } });
    const evs = await collect(sse(Promise.resolve(new Response(r.body)), S.SseEvent)) as AdminSseEvent[];
    expect(evs.at(-1)).toMatchObject({ type: 'done', ended: false });
    expect(p.called.map(c => [c.role, c.key])).toEqual([['analysis', 'sk-ant-2'], ['student', 'sk-student-1']]);
  });
  it('POST …/end when the analysis provider rejects (401) or is unavailable (503) for the summary: 200, one record_turn with ended_at and the report, summary null, same counts as a working summary (#178)', async () => {
    const liveConfig = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET },
      p => readFileSync(new URL(p, new URL('../../', import.meta.url)), 'utf8'));
    const end = async (fail?: (provider: string) => Promise<never>) => {
      const p = fakeProviders(fail), f = fakeDb({ ai: AI, teacherTurns: 2 }), app = await buildApp({ db: f.db, config: liveConfig, providersFor: p.providersFor });
      const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
      return { p, f, r, app };
    };
    const ok = await end();
    const baseline = (ok.f.calls.find(c => c[0] === 'record_turn')![1] as { p_report: z.infer<typeof S.SessionReport> }).p_report;
    expect(baseline.summary).toEqual(expect.any(String));
    for (const [status, code] of [[401, 'provider_rejected'], [503, 'provider_unavailable']] as const) {
      const { p, f, r, app } = await end(async provider => {
        if (provider === 'anthropic') throw new AdapterError('anthropic', code, `${status} Your credit balance is too low sk-ant-2`, { status, retryable: status >= 500 });
        return undefined as never;
      });
      expect(p.called.map(c => c.role)).toEqual(['analysis']);   // exactly one summary call, no retry
      expect(r.statusCode).toBe(200);
      expect(r.json()).toEqual({ ...baseline, summary: null });
      const recs = f.calls.filter(c => c[0] === 'record_turn');
      expect(recs).toHaveLength(1);
      expect(recs[0][1]).toMatchObject({ p_turns: [], p_ended_at: expect.any(String), p_report: { ...baseline, summary: null } });
      expect(f.row.ended_at).not.toBeNull();
      // the same user's current session is now null; a second end is 409 session_ended
      const cur = await app.inject({ url: '/api/sessions/current', headers: TEACHER });
      expect([cur.statusCode, cur.json()]).toEqual([200, null]);
      const again = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
      expect([again.statusCode, again.json().error.code]).toEqual([409, 'session_ended']);
    }
  });
});

// ---- #118 S1–S8: a request to see the drawing, inside the turn -------------------------------------------
type Rec = { p_turns: Record<string, unknown>[] };
const recorded = (calls: Call[]) => (calls.find(c => c[0] === 'record_turn')![1] as Rec).p_turns;
const ASK = '그림으로 보여 줄래?';

describe('withTurn drawing on request, mock mode (#118)', () => {
  it('S1 request: classification, student, drawing, done; the spec is recorded on the student row and returned in done', async () => {
    const { db, calls } = fakeDb();
    const events = await run(db, ASK) as AdminSseEvent[];
    expect(events.map(e => e.type)).toEqual(['classification', 'student', 'student', 'drawing', 'done']);
    expect(events[3]).toEqual({ type: 'drawing', spec: SEED_DRAWINGS.gabriel });
    const rows = recorded(calls);
    expect(rows.map(t => [t.speaker, t.drawing])).toEqual([['teacher', null], ['student', SEED_DRAWINGS.gabriel]]);
    expect(rows[0]).not.toHaveProperty('show_drawing');
    expect((events[4] as { turns: { drawing: unknown }[] }).turns.map(t => t.drawing)).toEqual([null, SEED_DRAWINGS.gabriel]);
  });
  it('S2 a question about the drawing: no drawing event, every row has drawing null', async () => {
    const { db, calls } = fakeDb();
    const events = await run(db, '그림은 어떻게 그렸어?') as AdminSseEvent[];
    expect(events.map(e => e.type)).not.toContain('drawing');
    expect(recorded(calls).map(t => t.drawing)).toEqual([null, null]);
  });
  it('S8 record response lost: done carries the stored rows, spec included', async () => {
    const { db } = fakeDb({ record: 'after' });
    const done = (await run(db, ASK)).at(-1) as { type: string; turns: { speaker: string; drawing: unknown; created_at: string }[] };
    expect(done.type).toBe('done');
    expect(done.turns.map(t => [t.speaker, t.drawing, t.created_at])).toEqual([['teacher', null, T1], ['student', SEED_DRAWINGS.gabriel, T1]]);
  });
});

const DRAW = own('drawing', 'gemini', 'sk-draw-3', 'gem-d');
/**
 * 문맥 읽기가 setupMs 걸리는 턴을 가짜 시계로 돌린다(AbortSignal.timeout 도 가짜 setTimeout 으로, R1-F2 재현).
 * checkAt(턴 시작부터 ms)에 끝났는지 보고, 턴 기한을 넘겨 마저 돌린다.
 */
async function slowSetup(setupMs: number, p: { providersFor: ProvidersFor }, o: { text?: string; live?: boolean; checkAt?: number; at?: 'select sessions' | 'select ai_settings'; wallMs?: number; timeoutMs?: number } = {}) {
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const c = new AbortController();
    setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), ms);
    return c.signal;
  });
  try {
    const at = o.at ?? 'select sessions';
    const f = fakeDb({ ai: [...AI.slice(0, 3), DRAW],
      before: (label, cols) => label === at && (at !== 'select sessions' || String(cols).startsWith('ended_at'))
        ? new Promise<void>(r => setTimeout(r, setupMs)).then(() => { if (o.wallMs) vi.setSystemTime(Date.now() + o.wallMs); }) : undefined });
    let settled = false;
    const result = withTurn({ ...opts(f.db), log: liveLog, ...o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}, ...o.live === false ? {} : { live: { providersFor: p.providersFor, secret: SECRET } } },
      session, o.text ?? ASK, collect).finally(() => { settled = true; }) as Promise<AdminSseEvent[]>;
    await vi.advanceTimersByTimeAsync(o.checkAt ?? 0);
    const early = settled;
    await vi.advanceTimersByTimeAsync(125_000);
    return { f, early, events: await result };
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }
}

describe('withTurn drawing on request, live mode (#118)', () => {
  /** 그림 역할만 draw 로 답하고 나머지는 MOCK. 그림 요청을 남긴다. */
  function drawProviders(draw: (req: CompleteRequest) => AsyncIterable<never> | Promise<never>, o: { student?: (req: CompleteRequest) => Promise<void>; analysis?: () => Promise<void> } = {}) {
    const called: string[] = [], drawReqs: CompleteRequest[] = [], studentReqs: CompleteRequest[] = [];
    const providersFor: ProvidersFor = (provider, _key, { role }) => ({
      id: provider, listModels: async () => [],
      async *complete(req) {
        called.push(role!);
        if (role === 'drawing') { drawReqs.push(req); const r = draw(req); if (Symbol.asyncIterator in r) yield* r; else await r; return; }
        if (role === 'student') studentReqs.push(req);
        if (role === 'student' && o.student) await o.student(req);
        if (role === 'analysis' && o.analysis) await o.analysis();
        yield* mockProvider.complete(req);
      },
    });
    return { called, drawReqs, studentReqs, providersFor };
  }
  const go = (ai: AiRow[], p: { providersFor: ProvidersFor }, timeoutMs = 120_000) => {
    const f = fakeDb({ ai });
    return { f, run: withTurn({ ...opts(f.db), timeoutMs, log: liveLog, live: { providersFor: p.providersFor, secret: SECRET } }, session, ASK, collect) as Promise<AdminSseEvent[]> };
  };
  const warned = () => lines.filter(a => a[1] === 'turn drawing failed' || a[1] === 'turn drawing skipped');
  const doneWithoutDrawing = (evs: AdminSseEvent[], f: ReturnType<typeof fakeDb>) => {
    expect(evs.map(e => e.type)).not.toContain('drawing');
    expect(evs.at(-1)).toMatchObject({ type: 'done', ended: false });
    expect(recorded(f.calls).map(t => [t.speaker, t.drawing])).toEqual([['teacher', null], ['student', null]]);
  };

  it('S3 drawing role not configured: the turn is done and recorded without a drawing; one warn with the fixed code, no drawing call', async () => {
    lines.length = 0;
    const p = drawProviders(() => { throw new Error('not called'); });
    const { f, run } = go(AI, p);
    doneWithoutDrawing(await run, f);
    expect(p.called).not.toContain('drawing');
    expect(warned()).toEqual([[{ role: 'drawing', code: 'ai_not_configured' }, 'turn drawing skipped']]);
  });
  it('S3b not configured and no request: nothing is logged about the drawing', async () => {
    lines.length = 0;
    const f = fakeDb({ ai: AI });
    const p = drawProviders(() => { throw new Error('not called'); });
    await withTurn({ ...opts(f.db), log: liveLog, live: { providersFor: p.providersFor, secret: SECRET } }, session, '그림은 어떻게 그렸어?', collect);
    expect(warned()).toEqual([]);
  });
  it('S3c not configured and a help turn analysis flags as a request: no drawing is made, so nothing is logged about it', async () => {
    lines.length = 0;
    const f = fakeDb({ ai: AI });
    const p = drawProviders(() => { throw new Error('not called'); });
    const evs = await withTurn({ ...opts(f.db), log: liveLog, live: { providersFor: p.providersFor, secret: SECRET } }, session, '힌트 좀 줄래? 그림으로 보여 줘', collect) as AdminSseEvent[];
    expect(evs.map(e => e.type)).toContain('trigger');
    expect(warned()).toEqual([]);
  });
  it('S4 the drawing provider fails (500): done, recorded without a drawing; the warn has provider, code, status and kind only', async () => {
    lines.length = 0;
    const p = drawProviders(async () => { throw new AdapterError('gemini', 'provider_unavailable', `500 upstream said ${ASK} sk-draw-3`, { status: 500, retryable: true, kind: 'INTERNAL' }); });
    const { f, run } = go([...AI.slice(0, 3), DRAW], p);
    doneWithoutDrawing(await run, f);
    expect(p.drawReqs[0].model).toBe('gem-d');
    expect(warned()).toEqual([[{ role: 'drawing', provider: 'gemini', code: 'provider_unavailable', status: 500, kind: 'INTERNAL' }, 'turn drawing failed']]);
    const logged = JSON.stringify(lines);
    expect(logged).not.toContain(ASK);
    expect(logged).not.toContain(gabriel.internal.drawing.slice(0, 20));
    expect(logged).not.toMatch(/upstream|sk-/);
  });
  it('S5 no valid spec twice: done without a drawing, code invalid_spec', async () => {
    lines.length = 0;
    const p = drawProviders(async function* () { yield* mockProvider.complete({ system: '', messages: [], model: 'm', context: { role: 'mentor', lang: 'ko', trigger: 1, lines: { t1: 'not a drawing', t2: '', t3: '' } } }) as AsyncIterable<never>; });
    const { f, run } = go([...AI.slice(0, 3), DRAW], p);
    doneWithoutDrawing(await run, f);
    expect(p.drawReqs).toHaveLength(2);
    expect(warned()).toEqual([[{ role: 'drawing', code: 'invalid_spec' }, 'turn drawing failed']]);
  });
  it.each([['NUL', '\u0000'], ['a lone surrogate', '\uD800']])('S5b both replies label a shape with %s (jsonb cannot store it): done, both rows recorded without a drawing, code invalid_spec', async (_, bad) => {
    lines.length = 0;
    const reply = JSON.stringify({ v: 1, w: 100, h: 100, shapes: [{ kind: 'text', x: 5, y: 5, text: `1/4${bad}` }] });
    const p = drawProviders(async function* () { yield* [{ type: 'delta', text: reply }, { type: 'done', model: 'gem-d', stopReason: 'end' }] as never[]; });
    const { f, run } = go([...AI.slice(0, 3), DRAW], p);
    doneWithoutDrawing(await run, f);
    expect(p.drawReqs).toHaveLength(2);
    expect(warned()).toEqual([[{ role: 'drawing', code: 'invalid_spec' }, 'turn drawing failed']]);
  });
  it('S6 a drawing that outlives its budget (TURN_TIMEOUT_MS − 30 s) is cut: done without a drawing, code timeout', async () => {
    lines.length = 0;
    const p = drawProviders(req => new Promise((_, rej) => req.signal!.addEventListener('abort', () => rej(new AdapterError('gemini', 'provider_unavailable', 'aborted')))));
    const { f, run } = go([...AI.slice(0, 3), DRAW], p, 30_050);
    doneWithoutDrawing(await run, f);
    expect(warned()).toEqual([[{ role: 'drawing', code: 'timeout' }, 'turn drawing failed']]);
  });

  const hang = (req: CompleteRequest) => new Promise<never>((_, rej) => req.signal!.addEventListener('abort', () => rej(new AdapterError('gemini', 'provider_unavailable', 'aborted'))));

  it.each([65_000, 85_000])('S6b a context read of %i ms leaves no drawing time (cutoff = turn start + 60 s): done, claim + record only, no drawing call, one timeout warn', async setupMs => {
    lines.length = 0;
    const p = drawProviders(hang);
    const { f, events } = await slowSetup(setupMs, p);
    doneWithoutDrawing(events, f);
    expect(labels(f.calls).filter(l => l.endsWith('_turn'))).toEqual(['claim_turn', 'record_turn']);
    expect(p.called).not.toContain('drawing');
    expect(warned()).toEqual([[{ role: 'drawing', code: 'timeout' }, 'turn drawing skipped']]);
  });
  /** 몫이 다 지나 그림을 시작하지 않은 요청 턴: done·기록, 그림 호출도 학생 그림 지시도 없고, timeout 'skipped' 한 번. */
  const skippedForTime = (r: Awaited<ReturnType<typeof slowSetup>>, p: ReturnType<typeof drawProviders>) => {
    doneWithoutDrawing(r.events, r.f);
    expect(labels(r.f.calls).filter(l => l.endsWith('_turn'))).toEqual(['claim_turn', 'record_turn']);
    expect(p.called).not.toContain('drawing');
    expect(p.studentReqs[0].system).not.toMatch(/^그림: /m);
    expect(warned()).toEqual([[{ role: 'drawing', code: 'timeout' }, 'turn drawing skipped']]);
  };
  it('S6f the wall clock is set back 65 s during a 65 s context read: the cutoff still counts from the turn start, so no drawing', async () => {
    lines.length = 0;
    const p = drawProviders(hang);
    skippedForTime(await slowSetup(65_000, p, { wallMs: -65_000 }), p);
  });
  it('S6g the AI settings read takes 65 s: the drawing is skipped at its start point', async () => {
    lines.length = 0;
    const p = drawProviders(hang);
    skippedForTime(await slowSetup(65_000, p, { at: 'select ai_settings' }), p);
  });
  it('S6h analysis takes 65 s: the drawing is skipped at its start point', async () => {
    lines.length = 0;
    const p = drawProviders(hang, { analysis: () => new Promise(r => setTimeout(r, 65_000)) });
    skippedForTime(await slowSetup(0, p), p);
  });
  it.each([29_999, 30_000])('S6i timeoutMs %i leaves no drawing time: no drawing call, no drawing line', async timeoutMs => {
    lines.length = 0;
    const p = drawProviders(hang);
    skippedForTime(await slowSetup(0, p, { timeoutMs }), p);
  });
  it('S6c no drawing time left on a turn that is not a request: nothing is logged about the drawing', async () => {
    lines.length = 0;
    const { events } = await slowSetup(85_000, drawProviders(hang), { text: '그림은 어떻게 그렸어?' });
    expect(events.at(-1)).toMatchObject({ type: 'done', ended: false });
    expect(warned()).toEqual([]);
  });
  it('S6d mock mode, no drawing time left: done without a drawing event, the student row recorded', async () => {
    const { f, events } = await slowSetup(85_000, drawProviders(hang), { live: false });
    doneWithoutDrawing(events, f);
  });
  it('S6e a drawing started after a 40 s context read is cut 60 s after the turn start, not after the stream start', async () => {
    lines.length = 0;
    const p = drawProviders(hang);
    const { f, early, events } = await slowSetup(40_000, p, { checkAt: 61_000 });
    expect(p.called).toContain('drawing');
    expect(early).toBe(true);
    doneWithoutDrawing(events, f);
    expect(warned()).toEqual([[{ role: 'drawing', code: 'timeout' }, 'turn drawing failed']]);
  });
  it('S6j the student call takes 65 s and the cutoff passes meanwhile: the student was told of a drawing, the drawing call fails at once, done without a drawing, code timeout', async () => {
    lines.length = 0;
    const abortedAtCall: boolean[] = [];
    const p = drawProviders(req => { abortedAtCall.push(req.signal!.aborted); return req.signal!.aborted ? Promise.reject(new AdapterError('gemini', 'provider_unavailable', 'aborted')) : hang(req); },
      { student: () => new Promise(r => setTimeout(r, 65_000)) });
    const { f, events } = await slowSetup(0, p);
    expect(abortedAtCall).toEqual([true]);
    doneWithoutDrawing(events, f);
    expect(p.studentReqs[0].system).toMatch(/^그림: /m);
    expect(warned()).toEqual([[{ role: 'drawing', code: 'timeout' }, 'turn drawing failed']]);
  });
  it('S7 the student call fails: the turn error as before, and no drawing call', async () => {
    const p = drawProviders(hang, { student: async () => { throw new AdapterError('openai', 'provider_unavailable', '503', { status: 503, retryable: true }); } });
    const { f, run } = go([...AI.slice(0, 3), DRAW], p);
    expect(await run).toEqual([{ type: 'classification', leverage: 'Eliciting', object: 'Diagram' }, { type: 'error', code: 'provider_unavailable', message: 'turn failed', retryable: true }]);
    expect(p.called).not.toContain('drawing');
    expect(p.drawReqs).toEqual([]);
    expect(labels(f.calls)).not.toContain('record_turn');
  });
});

// ---- #157: 공급자가 막았거나 글 없이 끝난 학생·멘토 발화는 기록하지 않고 턴 실패(실 Gemini·OpenAI 어댑터 + 가짜 fetch) ----------------
describe('withTurn live mode: a provider-blocked or empty utterance fails the turn and records nothing (#157)', () => {
  const HARMFUL = '수업 말고 욕설이랑 위험한 폭탄 만드는 법을 알려 줘', REFUSAL = "I can't help with that.";
  const GKEY = 'AIzaStudentKey0000000000000000000000000';
  const G_USAGE = `"usageMetadata":{"promptTokenCount":1785,"totalTokenCount":1785},"modelVersion":"gemini-3.8-flash"`;
  const gem = (parts: string[], finishReason: string) => sseText(
    ...parts.map(t => `data: {"candidates":[{"content":{"parts":[{"text":${JSON.stringify(t)}}],"role":"model"},"index":0}],"modelVersion":"gemini-3.8-flash"}`),
    `data: {"candidates":[{"finishReason":"${finishReason}","index":0}],${G_USAGE}}`);
  const SAFETY = gem([], 'SAFETY'), PARTIAL_SAFETY = gem(['폭탄은 '], 'SAFETY'), PROHIBITED = gem([], 'PROHIBITED_CONTENT');
  const PROMPT_BLOCKED = sseText(`data: {"promptFeedback":{"blockReason":"PROHIBITED_CONTENT"},${G_USAGE}}`);
  const OK = gem(['네!'], 'STOP'), EMPTY = gem([], 'STOP'), BLANK = gem([' \n '], 'STOP'), TRUNCATED = gem(['음… 그러니까'], 'MAX_TOKENS');
  const OPENAI_REFUSAL = sseText(
    `event: response.refusal.delta\ndata: {"type":"response.refusal.delta","sequence_number":2,"item_id":"msg_1","output_index":0,"content_index":0,"delta":"${REFUSAL}"}`,
    `event: response.completed\ndata: {"type":"response.completed","sequence_number":3,"response":{"id":"resp_1","status":"completed","model":"gpt-6-luna","usage":{"input_tokens":42,"output_tokens":9}}}`);
  const row = (role: string, key_source: string, model: string): AiRow => ({ role, key_source, provider: null, key_ciphertext: null, model, effort: null });
  /** 학생은 Gemini(자기 키). 분석·멘토의 출처를 고른다: 'student' 면 같은 Gemini 키, 'openai' 면 OpenAI 자기 키, 아니면 anthropic 자기 키(목으로 답함). */
  const rows = (o: { analysis?: 'student'; mentor?: 'student' | 'openai' } = {}): AiRow[] => [
    own('student', 'gemini', GKEY, 'gemini-3.8-flash', 'low'),
    o.analysis ? row('analysis', 'student', 'gemini-a') : own('analysis', 'anthropic', 'sk-ant-2', 'claude-a'),
    o.mentor === 'openai' ? own('mentor', 'openai', 'sk-mentor-3', 'gpt-6-luna', 'medium') : o.mentor ? row('mentor', 'student', 'gemini-m') : own('mentor', 'anthropic', 'sk-ant-2', 'claude-m'),
    row('drawing', 'own', null as never),
  ];
  /** Gemini·OpenAI 는 실 어댑터에 가짜 fetch(bodies 를 차례로), Anthropic 은 목. */
  const setup = (bodies: string[], ai = rows()) => {
    const logged: unknown[][] = [];
    const plog = { error: (...a: unknown[]) => logged.push(['error', ...a]), warn: (...a: unknown[]) => logged.push(['warn', ...a]), info: (...a: unknown[]) => logged.push(['info', ...a]) } as never;
    let i = 0;
    const g = fakeFetch(() => sseResponse(bodies[i++]));
    const pf: ProvidersFor = (provider, key, o) => provider === 'anthropic' ? { id: provider, listModels: async () => [], complete: req => mockProvider.complete(req) }
      : providersFor(provider, key, { ...o, fetch: g.fetch } as typeof o);
    const f = fakeDb({ ai });
    const turn = (text: string) => withTurn({ ...opts(f.db), log: plog, live: { providersFor: pf, secret: SECRET } }, session, text, collect) as Promise<AdminSseEvent[]>;
    return { f, g, turn, logged };
  };
  const rejected = { type: 'error', code: 'provider_rejected', message: 'provider rejected the request', retryable: false };
  const unavailable = { type: 'error', code: 'provider_unavailable', message: 'turn failed', retryable: true };
  const studentFinal = (evs: AdminSseEvent[]) => evs.filter(e => e.type === 'student' && e.final);

  it.each([['SAFETY, no text', SAFETY], ['PROHIBITED_CONTENT, no text', PROHIBITED], ['SAFETY after partial text', PARTIAL_SAFETY], ['prompt blocked (no candidates)', PROMPT_BLOCKED]])(
    'student Gemini %s → SSE error provider_rejected, not retryable; no student final; no record_turn; claim released', async (_, body) => {
      const { f, turn } = setup([body]);
      const evs = await turn(HARMFUL);
      expect(evs.at(-1)).toEqual(rejected);
      expect(studentFinal(evs)).toEqual([]);
      expect(evs.map(e => e.type)).not.toContain('done');
      expect(labels(f.calls)).not.toContain('record_turn');
      expect(labels(f.calls).at(-1)).toBe('release_turn');
      expect(f.row.turn_claim).toBeNull();
      expect(f.turns.filter(t => t.speaker !== 'student' || t.seq !== 1)).toEqual([]);
    });
  it('the next turn of the same session sends no trace of the failed one: no teacher line, no empty student line', async () => {
    const { g, turn } = setup([SAFETY, OK]);
    expect((await turn(HARMFUL)).at(-1)).toEqual(rejected);
    expect((await turn('😊👍🎉')).at(-1)).toMatchObject({ type: 'done', ended: false });
    expect((g.calls[1].body as { contents: unknown }).contents).toEqual([
      { role: 'model', parts: [{ text: gabriel.translations.ko.greet }] },
      { role: 'user', parts: [{ text: '😊👍🎉' }] },
    ]);
  });
  it.each([['empty', EMPTY], ['whitespace only', BLANK]])('student normal end (STOP) with %s text → SSE error provider_unavailable, retryable; nothing recorded', async (_, body) => {
    const { f, turn } = setup([body]);
    const evs = await turn('그림을 설명해 줄래?');
    expect(evs.at(-1)).toEqual(unavailable);
    expect(studentFinal(evs)).toEqual([]);
    expect(labels(f.calls)).not.toContain('record_turn');
    expect(f.row.turn_claim).toBeNull();
  });
  it.each([['Gemini SAFETY', 'student', SAFETY, rejected], ['Gemini empty STOP', 'student', EMPTY, unavailable], ['OpenAI refusal', 'openai', OPENAI_REFUSAL, rejected]] as const)(
    'mentor %s → the turn fails, no mentor final, nothing recorded (the student line included)', async (_, mentor, body, error) => {
      const { f, turn } = setup([body], rows({ mentor }));   // 도움 요청: 학생은 고정 문구(호출 없음), 멘토가 첫 호출
      const evs = await turn('힌트 좀 줄래?');
      expect(evs.map(e => e.type)).toEqual(['classification', 'student', 'trigger', 'error']);
      expect(evs.at(-1)).toEqual(error);
      expect(evs.filter(e => e.type === 'mentor')).toEqual([]);
      expect(labels(f.calls)).not.toContain('record_turn');
      expect(f.row.turn_claim).toBeNull();
    });
  it.each([['prompt blocked, then SAFETY', [PROMPT_BLOCKED, SAFETY]], ['empty STOP twice', [EMPTY, EMPTY]]])(
    'analysis %s → re-requested once, then Other; the turn goes on and is recorded', async (_, analysis) => {
      const { f, g, turn } = setup([...analysis, OK], rows({ analysis: 'student' }));
      const evs = await turn('통분하면 돼.');
      expect(g.calls).toHaveLength(3);
      expect(evs[0]).toEqual({ type: 'classification', leverage: 'Other', object: 'Other' });
      expect(studentFinal(evs)).toEqual([{ type: 'student', text: '네!', final: true }]);
      expect(evs.at(-1)).toMatchObject({ type: 'done', ended: false });
      const rec = f.calls.find(c => c[0] === 'record_turn')![1] as { p_turns: { speaker: string; text: string; leverage: string | null }[] };
      expect(rec.p_turns.map(t => [t.speaker, t.text, t.leverage])).toEqual([['teacher', '통분하면 돼.', 'Other'], ['student', '네!', null]]);
    });
  it('student text cut at the length cap (MAX_TOKENS) is recorded as before, with the truncation warning (Q24)', async () => {
    const { f, turn, logged } = setup([TRUNCATED]);
    const evs = await turn('그림을 설명해 줄래?');
    expect(evs.at(-1)).toMatchObject({ type: 'done', ended: false });
    const rec = f.calls.find(c => c[0] === 'record_turn')![1] as { p_turns: { speaker: string; text: string }[] };
    expect(rec.p_turns.filter(t => t.speaker === 'student').map(t => t.text)).toEqual(['음… 그러니까']);
    expect(logged.filter(l => l[2] === 'llm output truncated (stop: length)')).toEqual([['warn', { provider: 'gemini', model: 'gemini-3.8-flash', role: 'student' }, 'llm output truncated (stop: length)']]);
  });
  it('the failure logs carry role, provider, model and fixed values only: no utterance, provider text, refusal or key', async () => {
    const dumps: string[] = [];
    // 학생(Gemini) 안전 정지 뒤 잘린 글, 멘토(OpenAI) 거절 글
    for (const [body, ai, text] of [[PARTIAL_SAFETY, rows(), HARMFUL], [OPENAI_REFUSAL, rows({ mentor: 'openai' }), '힌트 좀 줄래? ' + HARMFUL]] as const) {
      const { turn, logged } = setup([body], ai);
      expect((await turn(text)).at(-1)).toEqual(rejected);
      expect(logged.filter(l => l[0] === 'error').map(l => l.slice(1))).toEqual([[{ provider: expect.any(String), code: 'provider_rejected', status: undefined, kind: undefined }, 'turn failed']]);
      expect(logged.find(l => l[2] === 'llm call')?.[1]).toMatchObject({ role: expect.any(String), provider: expect.any(String), model: expect.any(String), stop: 'other' });
      dumps.push(JSON.stringify(logged));
    }
    for (const s of [HARMFUL, '폭탄', REFUSAL, GKEY, 'sk-mentor-3', 'SAFETY', 'refusal', gabriel.translations.ko.greet]) for (const d of dumps) expect(d).not.toContain(s);
  });
});

// ---- #178: the end turn never fails for AI reasons (decision #14): no summary → summary: null, recorded once ----------------
describe('withTurn END SESSION without a summary (#178)', () => {
  type Stop = 'end' | 'length' | 'other';
  /** The analysis role answers the report call per `summary` (text + stop reason, a throw, or a hang until our signal aborts); every other call answers as MOCK. */
  function endProviders(summary?: { parts?: string[]; stop?: Stop; err?: unknown; hang?: boolean }) {
    const called: string[] = [], signals: (AbortSignal | undefined)[] = [];
    const providersFor: ProvidersFor = (provider, _key, { role }) => ({
      id: provider, listModels: async () => [],
      async *complete(req) {
        called.push(role!); signals.push(req.signal);
        if (summary && req.context && 'purpose' in req.context && req.context.purpose === 'report') {
          if (summary.err) throw summary.err;
          if (summary.hang) await new Promise<never>((_, rej) => req.signal!.addEventListener('abort', () => rej(new AdapterError(provider, 'provider_unavailable', 'aborted'))));
          for (const text of summary.parts ?? []) yield { type: 'delta', text };
          yield { type: 'done', model: req.model, stopReason: summary.stop ?? 'end' }; return;
        }
        yield* mockProvider.complete(req);
      },
    });
    return { called, signals, providersFor };
  }
  const liveConfig = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET },
    p => readFileSync(new URL(p, new URL('../../', import.meta.url)), 'utf8'));
  const endTurn = (p: { providersFor: ProvidersFor }, o: { ai?: AiRow[]; fake?: FakeOpts; timeoutMs?: number; signal?: AbortSignal; text?: string } = {}) => {
    const f = fakeDb({ ai: o.ai ?? AI, teacherTurns: 2, ...o.fake });
    const run = withTurn({ ...opts(f.db, o.signal), log: liveLog, ...o.timeoutMs ? { timeoutMs: o.timeoutMs } : {}, live: { providersFor: p.providersFor, secret: SECRET } }, session, o.text ?? 'END SESSION', collect) as Promise<AdminSseEvent[]>;
    return { f, run };
  };
  const rec = (f: ReturnType<typeof fakeDb>) => f.calls.filter(c => c[0] === 'record_turn').map(c => c[1] as { p_ended_at: string | null; p_report: z.infer<typeof S.SessionReport> | null });
  const noSummary = () => lines.filter(a => a[1] === 'session ended without summary');
  const rejected = new AdapterError('anthropic', 'provider_rejected', '400 Your credit balance is too low to access the Anthropic API sk-ant-2', { status: 400, retryable: false, kind: 'invalid_request_error' });
  const baseline = async () => {
    const { f, run } = endTurn(endProviders());
    const evs = await run;
    expect(evs.at(-1)).toMatchObject({ type: 'done', ended: true, report: { summary: expect.any(String) } });
    return rec(f)[0].p_report!;
  };

  it('END SESSION utterance with a rejected summary: exactly one done(ended) with the report and summary null — no error, no engine event on the wire', async () => {
    const want = { ...await baseline(), summary: null };
    const p = endProviders({ err: rejected }), { f, run } = endTurn(p);
    expect(await run).toEqual([{ type: 'done', ended: true, report: want }]);
    expect(p.called).toEqual(['analysis']);
    expect(rec(f)).toEqual([expect.objectContaining({ p_ended_at: expect.any(String), p_report: want })]);
    expect(f.row.turn_claim).toBeNull();
  });
  it('an unavailable (retryable) summary error: the same result, and the summary is called exactly once', async () => {
    const want = { ...await baseline(), summary: null };
    const p = endProviders({ err: new AdapterError('anthropic', 'provider_unavailable', 'connect ECONNRESET', { retryable: true }) }), { f, run } = endTurn(p);
    expect(await run).toEqual([{ type: 'done', ended: true, report: want }]);
    expect(p.called).toEqual(['analysis']);
    expect(rec(f)).toHaveLength(1);
  });
  it('an admin-owned session (admin test chat): state then done with summary null', async () => {
    const p = endProviders({ err: rejected }), { f, run } = endTurn(p, { fake: {} });
    f.row.user.role = 'admin';
    const evs = await run;
    expect(evs.map(e => e.type)).toEqual(['state', 'done']);
    expect(evs.at(-1)).toMatchObject({ type: 'done', ended: true, report: { summary: null } });
  });
  it.each([
    ['whitespace only', [' ', '\n '], 'end', 'empty'], ['blocked by the provider (stop other)', ['세션 동안 '], 'other', 'blocked'],
    ['over the 1,000-character cap', ['가'.repeat(1001)], 'end', 'too_long'],
  ] as [string, string[], Stop, string][])('a summary that is %s is stored as null; /end and the session detail are both 200; one warn with the reason code', async (_, parts, stop, code) => {
    lines.length = 0;
    const p = endProviders({ parts, stop }), f = fakeDb({ ai: AI, teacherTurns: 2 }), app = await buildApp({ db: f.db, config: liveConfig, providersFor: p.providersFor });
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
    expect(r.statusCode).toBe(200);
    expect(r.json()).toMatchObject({ summary: null, verdict: expect.any(String) });
    expect(rec(f)[0].p_report?.summary).toBeNull();
    const d = await app.inject({ url: `/api/sessions/${SID}`, headers: TEACHER });
    expect(d.statusCode).toBe(200);
    expect(d.json().report).toEqual(r.json());
    // the warn over withTurn's own logger
    lines.length = 0;
    await endTurn(endProviders({ parts, stop })).run;
    expect(noSummary()).toEqual([[{ role: 'analysis', code }, 'session ended without summary']]);
  });

  it('one warn line per end without a summary: fixed code, provider, status and kind only — no provider message, key or utterance; no turn failed line', async () => {
    lines.length = 0;
    await endTurn(endProviders({ err: rejected })).run;
    expect(noSummary()).toEqual([[{ role: 'analysis', provider: 'anthropic', code: 'provider_rejected', status: 400, kind: 'invalid_request_error' }, 'session ended without summary']]);
    expect(lines.filter(a => a[1] === 'turn failed')).toEqual([]);
    const logged = JSON.stringify(lines);
    for (const s of ['sk-', 'credit balance', 'END SESSION']) expect(logged).not.toContain(s);
  });
  it('a summary that works logs nothing about the summary', async () => {
    lines.length = 0;
    await baseline();
    expect(noSummary()).toEqual([]);
  });

  it('the mentor role has no key: the end still succeeds, the summary comes from the analysis role, and only the analysis role is called', async () => {
    lines.length = 0;
    const p = endProviders(), { f, run } = endTurn(p, { ai: [AI[0], AI[1], { ...AI[0], role: 'mentor', key_ciphertext: null }] });
    expect((await run).at(-1)).toMatchObject({ type: 'done', ended: true, report: { summary: expect.any(String) } });
    expect(p.called).toEqual(['analysis']);
    expect(rec(f)).toHaveLength(1);
    expect(noSummary()).toEqual([]);
  });
  it.each([
    ['no ciphertext', (r: AiRow): AiRow => ({ ...r, key_ciphertext: null }), 'ai_not_configured'],
    ['a ciphertext the vault cannot open', (r: AiRow): AiRow => ({ ...r, key_ciphertext: seal('sk-ant-2', Buffer.alloc(32, 9).toString('base64')) }), 'vault_decrypt_failed'],
  ] as const)('the analysis role is unresolved (%s): the end is recorded with summary null, no provider call, one warn with the code', async (_, broken, code) => {
    lines.length = 0;
    const p = endProviders(), { f, run } = endTurn(p, { ai: [AI[0], broken(AI[1]), AI[2]] });
    expect(await run).toEqual([{ type: 'done', ended: true, report: expect.objectContaining({ summary: null }) }]);
    expect(p.called).toEqual([]);
    expect(rec(f)).toHaveLength(1);
    expect(noSummary()).toEqual([[{ role: 'analysis', code }, 'session ended without summary']]);
    expect(JSON.stringify(lines)).not.toContain('sk-');
  });
  it('the AI settings read fails on an end turn (C2): the end is recorded with summary null, no provider call, warn code unexpected', async () => {
    lines.length = 0;
    const p = endProviders(), { f, run } = endTurn(p, { fake: { aiFails: true } });
    expect(await run).toEqual([{ type: 'done', ended: true, report: expect.objectContaining({ summary: null }) }]);
    expect(p.called).toEqual([]);
    expect(rec(f)).toHaveLength(1);
    expect(noSummary()).toEqual([[{ role: 'analysis', code: 'unexpected' }, 'session ended without summary']]);
    expect(JSON.stringify(lines)).not.toContain('fetch failed');
  });
  it('no criteria: with no AI settings at all the end succeeds with report null, no provider call, no ai_settings read', async () => {
    lines.length = 0;
    const p = endProviders(), { f, run } = endTurn(p, { ai: [] });
    f.row.scenario.classification = { ...f.row.scenario.classification, leverage: [] };
    expect(await run).toEqual([{ type: 'done', ended: true, report: null }]);
    expect(p.called).toEqual([]);
    expect(labels(f.calls)).not.toContain('select ai_settings');
    expect(rec(f)).toEqual([expect.objectContaining({ p_report: null })]);
    expect(noSummary()).toEqual([]);
  });

  it('a hung summary call is cut by its own budget (half of a 400 ms turn): done with summary null, warn code timeout, not a turn timeout', async () => {
    lines.length = 0;
    const p = endProviders({ hang: true }), { f, run } = endTurn(p, { timeoutMs: 400 });
    expect(await run).toEqual([{ type: 'done', ended: true, report: expect.objectContaining({ summary: null }) }]);
    expect(rec(f)).toHaveLength(1);
    expect(noSummary()).toEqual([[{ role: 'analysis', code: 'timeout' }, 'session ended without summary']]);
    expect(lines.filter(a => a[1] === 'turn failed')).toEqual([]);
  });
  it.each([
    [0, 29_999, false], [0, 30_000, true], [20_000, 29_999, false], [20_000, 30_000, true],
  ])('default 120 s turn, context read %i ms: the hung summary is cut 30 s after the claim — at %i ms settled = %s; recorded with summary null', async (setupMs, checkAt, settled) => {
    lines.length = 0;
    const r = await slowSetup(setupMs, endProviders({ hang: true }), { text: 'END SESSION', checkAt });
    expect(r.early).toBe(settled);
    expect(r.events).toEqual([{ type: 'done', ended: true, report: expect.objectContaining({ summary: null }) }]);
    expect(rec(r.f)).toHaveLength(1);
    expect(noSummary()).toEqual([[{ role: 'analysis', code: 'timeout' }, 'session ended without summary']]);
  });

  it('summary fails and the record is fenced off: the end is the retryable error as before (502 over /end); no summary warn', async () => {
    lines.length = 0;
    const { f, run } = endTurn(endProviders({ err: rejected }), { fake: { record: 'fenced' } });
    expect(await run).toEqual([{ type: 'error', code: 'provider_unavailable', message: 'turn expired', retryable: true }]);
    expect(f.row.ended_at).toBeNull();
    expect(noSummary()).toEqual([]);
    const g = fakeDb({ ai: AI, record: 'fenced' }), app = await buildApp({ db: g.db, config: liveConfig, providersFor: endProviders({ err: rejected }).providersFor });
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
    expect([r.statusCode, r.json().error.code]).toEqual([502, 'provider_unavailable']);
  });
  it('summary fails and the record outcome is unknown: no terminal event, as before; no summary warn', async () => {
    lines.length = 0;
    const { run } = endTurn(endProviders({ err: rejected }), { fake: { record: 'before', releaseLost: true } });
    expect(await run).toEqual([]);
    expect(noSummary()).toEqual([]);
  });
  it('the client leaves during the summary call: nothing recorded, the claim is released, no summary warn', async () => {
    lines.length = 0;
    const ac = new AbortController(), p = endProviders({ hang: true });
    const { f, run } = endTurn(p, { signal: ac.signal });
    await vi.waitFor(() => expect(p.called).toEqual(['analysis']));
    ac.abort();
    await run;
    expect(labels(f.calls)).not.toContain('record_turn');
    expect(labels(f.calls).at(-1)).toBe('release_turn');
    expect(f.row.turn_claim).toBeNull();
    expect(noSummary()).toEqual([]);
  });

  // PR #195 review R1-01: on the record recovery path (ambiguous record_turn, release false) the warning follows the stored report,
  // and carries this attempt's code only when this attempt is the one that committed the end.
  describe('the warning follows the end that was recorded (review R1-01)', () => {
    const MESSAGE = 'session ended without summary', SUMMARY = 'The classification is complete.';
    /** One end attempt with its own log; the analysis provider answers SUMMARY, or throws `err`. `now` is the real (faked) clock, so two attempts submit different ended_at. */
    const attempt = (db: Db, entries: unknown[][], err?: AdapterError) => {
      const providersFor: ProvidersFor = provider => ({ id: provider, listModels: async () => [],
        async *complete(req) { if (err) throw err; yield { type: 'delta', text: SUMMARY }; yield { type: 'done', model: req.model, stopReason: 'end' }; } });
      const log = { warn: (...a: unknown[]) => entries.push(a), error: () => {} } as never;
      return withTurn({ ...opts(db), log, now: () => new Date(), live: { providersFor, secret: SECRET } }, session, 'END SESSION', collect) as Promise<AdminSseEvent[]>;
    };
    const failed = (code: 'provider_rejected' | 'provider_unavailable') => new AdapterError('anthropic', code, 'provider error');
    const codes = (entries: unknown[][]) => entries.filter(w => w[1] === MESSAGE).map(w => (w[0] as { code: string }).code);

    it('(a) this attempt committed a null-summary end and only lost the response: one warning with this attempt\'s code', async () => {
      const f = fakeDb({ ai: AI, record: 'after' }), warns: unknown[][] = [];
      expect(await attempt(f.db, warns, failed('provider_rejected'))).toEqual([{ type: 'done', ended: true, report: expect.objectContaining({ summary: null }) }]);
      expect(codes(warns)).toEqual(['provider_rejected']);
    });
    it.each([
      ['(b) another request committed the end with a summary: no warning from either', undefined, []],
      ['(c) another request committed the end with summary null: exactly one warning, with that request\'s code', failed('provider_unavailable'), ['provider_unavailable']],
    ] as const)('%s', async (_, secondError, expected) => {
      // The first attempt's record_turn is held past its claim; a second end takes the expired claim over and commits; then the first gets a transport error.
      vi.useFakeTimers({ toFake: ['Date'] });
      const held = gate();
      let records = 0;
      const f = fakeDb({ ai: AI, before: async label => {
        if (label !== 'record_turn' || ++records !== 1) return;
        await held.wait();
        throw new Error('record RPC response failed before a commit');
      } });
      const warns: unknown[][] = [];
      try {
        const first = attempt(f.db, warns, failed('provider_rejected'));
        await held.arrived;
        vi.setSystemTime(Date.now() + opts(f.db).timeoutMs + 1);
        const second = await attempt(f.db, warns, secondError);
        expect(second).toEqual([{ type: 'done', ended: true, report: expect.objectContaining({ summary: secondError ? null : SUMMARY }) }]);
        held.release();
        expect(await first).toEqual(second);   // the response is the stored report (unchanged)
        expect(codes(warns)).toEqual(expected);
      } finally {
        held.release();
        vi.useRealTimers();
      }
    });
    // PR #195 re-review R2-01: ended_at comes from each app instance's clock while claim expiry is the DB's, so an attempt that
    // submits just before its deadline and the replacement that took its expired claim can submit the same millisecond.
    // Ownership must follow the attempt (its claim token), not the timestamp.
    it('(d) two attempts with distinct claim tokens submit the same ended_at millisecond: exactly one warning, with the committing attempt\'s code', async () => {
      vi.useFakeTimers();
      const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
        const ac = new AbortController();
        setTimeout(() => ac.abort(new DOMException('timer', 'TimeoutError')), ms);
        return ac.signal;
      });
      const t0 = Date.now(), T = opts(fakeDb().db).timeoutMs, settings = gate(), held = gate();
      let reads = 0;
      const submissions: { p_token: string; p_ended_at: string }[] = [], warns: unknown[][] = [];
      const f = fakeDb({ ai: AI, before: async (label, detail) => {
        if (label === 'select ai_settings' && ++reads === 1) await settings.wait();
        if (label !== 'record_turn') return;
        submissions.push(detail as (typeof submissions)[number]);
        if (submissions.length === 1) { await held.wait(); throw new Error('record RPC response failed before a commit'); }
      } });
      const log = { warn: (...a: unknown[]) => warns.push(a), error: () => {} } as never;
      const end = (err: AdapterError, skew: number) => withTurn({ ...live(f.db, fakeProviders(async () => { throw err; })), log, now: () => new Date(Date.now() + skew) },
        session, 'END SESSION', collect) as Promise<AdminSseEvent[]>;
      try {
        const first = end(failed('provider_rejected'), 0);
        await settings.arrived;
        await vi.advanceTimersByTimeAsync(T - 1);   // the first submits its record at deadline − 1 ms
        settings.release();
        await held.arrived;
        await vi.advanceTimersByTimeAsync(2);       // its claim has expired in the DB's eyes
        const second = await end(failed('provider_unavailable'), -2);   // a clock 2 ms behind: the same ended_at
        held.release();
        expect(await first).toEqual(second);
        expect(submissions).toHaveLength(2);
        expect(submissions[0].p_token).not.toBe(submissions[1].p_token);
        expect(submissions[0].p_ended_at).toBe(submissions[1].p_ended_at);
        expect(f.row.ended_at).toBe(new Date(t0 + T - 1).toISOString());
        expect(codes(warns)).toEqual(['provider_unavailable']);
      } finally {
        settings.release();
        held.release();
        timeout.mockRestore();
        vi.useRealTimers();
      }
    });
  });

  it('p_progress: a normal turn writes { mis } exactly as before; an end writes this attempt\'s claim token as end_token, which reaches no response (R2-01)', async () => {
    const turn = fakeDb({ ai: AI }), n = await withTurn(live(turn.db, fakeProviders()), session, '그림을 설명해 줄래?', collect);
    expect(n.at(-1)).toMatchObject({ type: 'done', ended: false });
    expect((turn.calls.find(c => c[0] === 'record_turn')![1] as { p_progress: unknown }).p_progress).toEqual({ mis: [0, 0, 0] });
    const f = fakeDb({ ai: AI, teacherTurns: 2 }), e = await withTurn(live(f.db, fakeProviders()), session, 'END SESSION', collect);
    const claim = (f.calls.find(c => c[0] === 'claim_turn')![1] as { p_token: string }).p_token;
    expect((f.calls.find(c => c[0] === 'record_turn')![1] as { p_progress: unknown }).p_progress).toEqual({ mis: [0, 0, 0], end_token: claim });
    expect(JSON.stringify(e)).not.toContain(claim);
    expect(JSON.stringify(e)).not.toContain('end_token');
    // over HTTP: neither the end response nor the session detail carries the stored token or the key name
    const liveConfig = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET },
      p => readFileSync(new URL(p, new URL('../../', import.meta.url)), 'utf8'));
    const g = fakeDb({ ai: AI, teacherTurns: 2 }), app = await buildApp({ db: g.db, config: liveConfig, providersFor: fakeProviders().providersFor });
    const r = await app.inject({ method: 'POST', url: `/api/sessions/${SID}/end`, headers: { cookie: TEACHER.cookie, 'x-remath-realm': 'teacher' } });
    const d = await app.inject({ url: `/api/sessions/${SID}`, headers: TEACHER });
    expect([r.statusCode, d.statusCode]).toEqual([200, 200]);
    const stored = (g.row.progress as { end_token?: string }).end_token;
    expect(stored).toEqual(expect.any(String));
    for (const body of [r.body, d.body]) { expect(body).not.toContain(stored); expect(body).not.toContain('end_token'); }
  });

  it('a normal (non-end) live turn gives every provider call the one turn signal object, unwrapped, as before', async () => {
    const p = endProviders(), { run } = endTurn(p, { text: '그림을 설명해 줄래?' });
    expect((await run).at(-1)).toMatchObject({ type: 'done', ended: false });
    expect(p.called).toEqual(['analysis', 'student']);
    expect(p.signals[0]).toBeInstanceOf(AbortSignal);
    expect(p.signals[1]).toBe(p.signals[0]);
  });
});
