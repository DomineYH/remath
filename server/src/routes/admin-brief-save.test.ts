// #211: what a scenario save does with the brief drawing slots. Text first, then the empty slots from the stored public text, each stored on its own:
// no failure, delay or overlap can lose the admin's text, change an existing or removed picture, or fail the save.
// The Data API stub applies save_scenario, publish_scenario and fill_brief_drawing as one step each; the SQL itself is db/migrations/0011_brief_drawings.test.ts.
import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { briefDrawingPrompt } from '@remath/prompts';
import { ScenarioInput, ScenarioSaved } from '@remath/shared';
import { AdapterError, briefMessage, type CompleteRequest } from '@remath/shared/engine';
import { MOCK_BRIEF_DRAWINGS, SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';
import type { ProvidersFor } from '../providers/types.ts';
import { seal } from '../vault.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stub rows mirror untyped PostgREST JSON
type Row = Record<string, any>;
type Input = z.infer<typeof ScenarioInput>;
const ROOT = new URL('../../../', import.meta.url);
const SECRET = Buffer.alloc(32, 5).toString('base64');
const config = (env: Record<string, string>) => loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', ...env }, p => readFileSync(new URL(p, ROOT), 'utf8'));
const mockConfig = config({ MOCK_LLM: '1' }), live = (timeout = '120000') => config({ MOCK_LLM: '0', KEY_VAULT_SECRET: SECRET, TURN_TIMEOUT_MS: timeout });
const SAMPLE = ScenarioInput.parse(JSON.parse(readFileSync(new URL('db/seed/scenarios/noah.json', ROOT), 'utf8')));
const EMPTY = { problem_drawing: null, solution_drawing: null };
/** The sample without its own pictures (#214): every slot is empty. */
const NOAH: Input = { ...SAMPLE, translations: { ko: { ...SAMPLE.translations.ko, ...EMPTY }, en: { ...SAMPLE.translations.en, ...EMPTY } } };
const DRAWN = SEED_DRAWINGS.gabriel, OLD = SEED_DRAWINGS.jiwoo;
const SLOTS = ['ko problem', 'ko solution', 'en problem', 'en solution'];
const ROLE = { role: 'drawing', key_source: 'own', provider: 'anthropic', key_ciphertext: seal('sk-ant-api03-KEY', SECRET), model: 'claude-d', effort: null };

/** NOAH with other values in one edition. */
const edit = (lang: 'ko' | 'en', o: Partial<Input['translations']['ko']>, from: Input = NOAH): Input => ({ ...from, translations: { ...from.translations, [lang]: { ...from.translations[lang], ...o } } });

let tick = Date.parse('2026-12-12T00:00:00Z');
const stamp = () => new Date(tick += 1000).toISOString();

interface Hooks { ai?: () => unknown; /** true = reading scenarios is refused */ unread?: () => boolean; /** 'error' = refused, 'lost' = applied but the reply is an error */ fill?: (a: Row) => 'error' | 'lost' | undefined }
function fakeDb(hooks: Hooks) {
  const t: Record<string, Row[]> = { scenarios: [], scenario_translations: [], audit_log: [] }, calls: string[] = [], fills: Row[] = [];
  const admin = { id: crypto.randomUUID(), nickname: 'admin', role: 'admin', pw_updated_at: stamp(), password_hash: 'x' };
  const tables: Record<string, () => Row[]> = {
    auth_sessions: () => [{ token_hash: sha256('adm'), realm: 'admin', expires_at: new Date(Date.now() + 3600_000).toISOString(), user: admin }],
    ai_settings: () => hooks.ai ? hooks.ai() as Row[] : [ROLE],
    scenarios: () => t.scenarios.map(s => ({ ...s, scenario_translations: t.scenario_translations.filter(x => x.scenario_id === s.id).map(({ scenario_id: _, ...x }) => x),
      group_scenarios: [], sessions: [{ count: 0 }], test_sessions: [{ count: 0 }] })),
  };
  const from = (table: string) => {
    const filters: ((r: Row) => boolean)[] = [];
    let one = false, values: Row | null = null;
    const run = async () => {
      calls.push(`${values ? 'insert' : 'select'} ${table}`);
      if (values) { t[table].push(values); return { data: null, error: null }; }
      if (table === 'scenarios' && hooks.unread?.()) return { data: null, error: { code: 'XX000', message: 'SENTINEL_DB' } };
      const rows = structuredClone(tables[table]().filter(r => filters.every(f => f(r))));
      return { data: one ? rows[0] ?? null : rows, error: null };
    };
    const b = { select: () => b, eq: (c: string, v: unknown) => { if (!c.includes('.')) filters.push(r => r[c] === v); return b; }, maybeSingle: () => { one = true; return b; },
      insert: (v: Row) => { values = v; return b; }, then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => run().then(ok, ko) };
    return b;
  };
  const RPC: Record<string, (a: Row) => boolean> = {
    save_scenario: ({ p_id, p_slug, p_input: { translations, ...cols } }) => {
      if (p_slug !== null) t.scenarios.push({ id: p_id, slug: p_slug, created_at: stamp() });
      const s = t.scenarios.find(x => x.id === p_id);
      if (!s) return false;
      Object.assign(s, structuredClone(cols), { status: 'draft', compiled_prompt: null, updated_at: stamp() });
      t.scenario_translations = [...t.scenario_translations.filter(x => x.scenario_id !== p_id), ...['ko', 'en'].map(lang => ({ scenario_id: p_id, lang, ...structuredClone(translations[lang]) }))];
      return true;
    },
    publish_scenario: a => {
      const s = t.scenarios.find(x => x.id === a.p_id && x.updated_at === a.p_expected_updated_at);
      return !!s && !!Object.assign(s, { status: 'published', compiled_prompt: a.p_compiled, updated_at: stamp() });
    },
    fill_brief_drawing: a => {
      const s = t.scenarios.find(x => x.id === a.p_scenario_id), { source } = a.p_slot, col = `${a.p_kind}_drawing`;
      const row = t.scenario_translations.find(x => x.scenario_id === a.p_scenario_id && x.lang === a.p_lang);
      if ((a.p_touch && s?.status !== 'draft') || !row || row[col] !== null || row.problem !== source.problem || (a.p_kind === 'solution' && row.student_solution !== source.student_solution)) return false;
      row[col] = structuredClone(a.p_slot);
      if (a.p_touch) s!.updated_at = stamp();
      return true;
    },
  };
  const rpc = async (name: string, args: Row) => {
    calls.push(`rpc ${name}`);
    const injected = name === 'fill_brief_drawing' ? (fills.push(args), hooks.fill?.(args)) : undefined;
    const data = injected === 'error' ? null : RPC[name](args);
    return injected ? { data: null, error: { code: 'XX000', message: 'SENTINEL_DB' } } : { data, error: null };
  };
  return { t, calls, fills, db: { from, rpc } as unknown as Db };
}

const where = (r: CompleteRequest) => {
  const kind = (r.context as { brief: { kind: 'problem' | 'solution' } }).brief.kind;
  return `${r.system === briefDrawingPrompt(kind, 'ko', mockConfig.templates) ? 'ko' : 'en'} ${kind}`;
};
type Reply = (at: string, n: number, req: CompleteRequest) => string | Promise<string>;
const draw: Reply = () => JSON.stringify(DRAWN);
/** Waits until the call is aborted, like the real adapters' fetch. */
const hang: Reply = (_, _n, req) => new Promise((_r, no) => req.signal!.addEventListener('abort', () => no(req.signal!.reason), { once: true }));

async function setup(o: Hooks & { config?: typeof mockConfig; reply?: Reply } = {}) {
  let logs = '';
  const f = fakeDb(o), reqs: CompleteRequest[] = [];
  const providersFor: ProvidersFor = provider => ({ id: provider, listModels: async () => [], async *complete(req) {
    reqs.push(req);
    yield { type: 'delta', text: await (o.reply ?? draw)(where(req), reqs.length, req) }; yield { type: 'done', model: req.model, stopReason: 'end' };
  } });
  const app = await buildApp({ db: f.db, config: o.config ?? live(), providersFor }, { logger: { level: 'info', stream: new Writable({ write(c, _e, cb) { logs += c; cb(); } }) } });
  const req = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: unknown) => app.inject({ method, url: `/api/admin/scenarios${url}`, payload: payload as object, cookies: { remath_admin: 'adm' } });
  const saved = async (p: ReturnType<typeof req>, status = 200) => {
    const r = await p;
    expect(r.statusCode, r.body).toBe(status);
    return ScenarioSaved.strict().parse(r.json());
  };
  const slot = (at: string) => { const [lang, kind] = at.split(' '); return f.t.scenario_translations.find(x => x.lang === lang)![`${kind}_drawing`]; };
  return { ...f, app, reqs, req, saved, create: (b: unknown = NOAH) => saved(req('POST', '', b), 201), asked: () => reqs.map(where).sort(), slots: () => Object.fromEntries(SLOTS.map(s => [s, slot(s)])),
    logs: () => logs, warns: () => logs.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(l => l.level >= 40).map(({ level: _l, time: _t, pid: _p, hostname: _h, reqId: _r, ...w }) => w) };
}
/** Brief_drawings as 'ko problem' → outcome. */
const outcomes = (s: z.infer<typeof ScenarioSaved>) => Object.fromEntries(s.brief_drawings.map(b => [`${b.lang} ${b.kind}`, b.outcome]));
const all = (outcome: string) => Object.fromEntries(SLOTS.map(s => [s, outcome]));
const source = (at: string, from: Input = NOAH) => {
  const [lang, kind] = at.split(' '), { problem, student_solution } = from.translations[lang as 'ko'];
  return kind === 'problem' ? { problem } : { problem, student_solution };
};
const gate = () => { let open!: () => void; const opened = new Promise<void>(r => { open = r; }); return { open, opened }; };
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('a save fills the empty slots (box 3)', () => {
  it('MOCK_LLM=1: 201, four pictures stored with the text they were made from, four generated', async () => {
    const s = await setup({ config: mockConfig }), r = await s.create();
    expect(outcomes(r)).toEqual(all('generated'));
    expect(s.slots()).toEqual(Object.fromEntries(SLOTS.map(at => [at, { spec: MOCK_BRIEF_DRAWINGS[at.split(' ')[1] as 'problem'].first, source: source(at) }])));
    expect(r.translations.ko.problem_drawing).toEqual(s.slots()['ko problem']);
    expect([r.status, s.reqs, s.calls.filter(c => c === 'select ai_settings')]).toEqual(['draft', [], []]);
    expect(s.t.audit_log.map(a => a.action)).toEqual(['scenario.create']);
  });
  it('live: each call has the prompt of its kind and language and the stored text; ai_settings is read once', async () => {
    const s = await setup();
    await s.create();
    const text = (at: string) => briefMessage({ kind: at.split(' ')[1] as 'problem', ...source(at) });
    expect(Object.fromEntries(s.reqs.map(r => [where(r), r.messages]))).toEqual(Object.fromEntries(SLOTS.map(at => [at, [{ role: 'user', content: text(at) }]])));
    expect(s.calls.filter(c => c === 'select ai_settings')).toHaveLength(1);
  });
  it('the four calls start before any of them finishes', async () => {
    const g = gate(), s = await setup({ reply: async () => { await g.opened; return JSON.stringify(DRAWN); } }), run = s.create();
    await vi.waitFor(() => expect(s.asked()).toEqual([...SLOTS].sort()));
    g.open();
    expect(outcomes(await run)).toEqual(all('generated'));
  });
  it('a blank student solution asks for no solution picture and reports nothing about it', async () => {
    const s = await setup(), r = await s.create(edit('ko', { student_solution: '  ' }));
    expect(outcomes(r)).toEqual({ 'ko problem': 'generated', 'en problem': 'generated', 'en solution': 'generated' });
    expect(s.asked()).not.toContain('ko solution');
  });
  it('text over the cap: no call, too_long, and the text is stored', async () => {
    const long = '가'.repeat(2001), s = await setup(), r = await s.create(edit('ko', { problem: long }));
    expect(outcomes(r)).toEqual({ 'ko problem': 'too_long', 'ko solution': 'too_long', 'en problem': 'generated', 'en solution': 'generated' });
    expect([r.translations.ko.problem, s.asked()]).toEqual([long, ['en problem', 'en solution']]);
  });
});

describe('a failed picture never fails the save', () => {
  const text = (s: Awaited<ReturnType<typeof setup>>) => s.t.scenario_translations.map(x => [x.lang, x.problem]);
  const TEXT = [['ko', NOAH.translations.ko.problem], ['en', NOAH.translations.en.problem]];
  it('every call fails: the text is saved by POST and by PUT, the slots stay empty, one log line each without text', async () => {
    const s = await setup({ reply: () => { throw new AdapterError('anthropic', 'provider_unavailable', 'SENTINEL_PROVIDER', { status: 529, kind: 'overloaded_error' }); } });
    const r = await s.create();
    expect(outcomes(r)).toEqual(all('failed'));
    expect([s.slots(), text(s)]).toEqual([Object.fromEntries(SLOTS.map(at => [at, null])), TEXT]);
    const line = (at: string) => ({ role: 'drawing', lang: at.split(' ')[0], kind: at.split(' ')[1], provider: 'anthropic', code: 'provider_unavailable', status: 529, kind_of_error: 'overloaded_error', msg: 'brief drawing failed' });
    expect(s.warns()).toEqual(expect.arrayContaining(SLOTS.map(line)));
    expect(s.warns()).toHaveLength(4);
    expect(outcomes(await s.saved(s.req('PUT', `/${r.id}`, NOAH)))).toEqual(all('failed'));
    for (const secret of ['SENTINEL_', NOAH.translations.ko.problem.slice(0, 12), 'sk-ant']) expect(s.logs()).not.toContain(secret);
  });
  it('one call fails: the other three are stored', async () => {
    const s = await setup({ reply: at => { if (at === 'en problem') throw new Error('x'); return JSON.stringify(DRAWN); } });
    expect(outcomes(await s.create())).toEqual({ ...all('generated'), 'en problem': 'failed' });
    expect(SLOTS.filter(at => s.slots()[at] === null)).toEqual(['en problem']);
  });
  it.each([
    ['the drawing role is not set up', () => [], 'ai_not_configured'],
    ['the settings read throws', () => { throw new Error('SENTINEL_DB'); }, 'unexpected'],
  ])('%s: four failed, one log line, the save succeeds', async (_, ai, code) => {
    const s = await setup({ ai });
    expect(outcomes(await s.create())).toEqual(all('failed'));
    expect([text(s), s.reqs]).toEqual([TEXT, []]);
    expect(s.warns()).toEqual([{ role: 'drawing', code, msg: 'brief drawing failed' }]);
  });
  it('one fill call fails: that slot is failed and the other three are stored', async () => {
    const s = await setup({ fill: a => a.p_lang === 'ko' && a.p_kind === 'solution' ? 'error' : undefined });
    expect(outcomes(await s.create())).toEqual({ ...all('generated'), 'ko solution': 'failed' });
    expect(s.warns()).toEqual([{ role: 'drawing', lang: 'ko', kind: 'solution', code: 'unexpected', msg: 'brief drawing failed' }]);
  });
  it('the reply of a fill is lost but the picture is stored: generated, so a publish still stops', async () => {
    const s = await setup({ fill: a => a.p_lang === 'ko' && a.p_kind === 'solution' ? 'lost' : undefined });
    expect(outcomes(await s.create())).toEqual(all('generated'));
  });
  it.each([['500000', 120_000], ['50000', 50_000]])('TURN_TIMEOUT_MS %s: calls still running at %i ms are cut, the pictures made so far stay', async (timeout, ms) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(d => {
      const c = new AbortController();
      setTimeout(() => c.abort(new DOMException('timeout', 'TimeoutError')), d);
      return c.signal;
    });
    const s = await setup({ config: live(timeout), reply: (at, n, req) => at === 'ko problem' ? JSON.stringify(DRAWN) : hang(at, n, req) }), run = s.create();
    let done = false;
    void run.then(() => { done = true; });
    for (let i = 0; i < 1000 && s.reqs.length < 4; i++) await new Promise(r => setImmediate(r));
    expect(s.reqs).toHaveLength(4);
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect([done, s.reqs[0].signal!.aborted]).toEqual([false, false]);
    await vi.advanceTimersByTimeAsync(1);
    expect(outcomes(await run)).toEqual({ ...all('failed'), 'ko problem': 'generated' });
    expect(s.warns().map(w => w.code)).toEqual(['timeout', 'timeout', 'timeout']);
  });
});

describe('the read after the generation fails: the text is stored, so the save still succeeds', () => {
  const FAILED_AT = 'en problem', SEEN = Object.fromEntries(SLOTS.map(at => [at, at === FAILED_AT ? null : { spec: DRAWN, source: source(at) }]));
  const shown = (r: z.infer<typeof ScenarioSaved>) => Object.fromEntries(SLOTS.map(at => { const [lang, kind] = at.split(' '); return [at, r.translations[lang as 'ko'][`${kind as 'problem'}_drawing`]]; }));
  /** Reads fail from the first fill on. One slot's picture fails and one fill is refused in the same save. */
  async function broken() {
    const at = { up: true, broken: false };
    const s = await setup({ unread: () => at.broken, reply: where => { if (!at.up || where === FAILED_AT) throw new Error('x'); return JSON.stringify(DRAWN); },
      fill: a => { at.broken = true; return a.p_lang === 'ko' && a.p_kind === 'solution' ? 'error' : undefined; } });
    return { s, at };
  }
  it.each(['POST', 'PUT'] as const)('%s: one scenario, answered with the pictures this save made, also one whose write was not confirmed; the failed slot is empty', async method => {
    const { s, at } = await broken();
    let r;
    if (method === 'POST') r = await s.create();
    else { at.up = false; const { id } = await s.create(); at.up = true; r = await s.saved(s.req('PUT', `/${id}`, NOAH)); }
    expect(s.t.scenarios.map(x => x.id)).toEqual([r.id]);
    expect([r.status, r.translations.ko.problem, outcomes(r), shown(r)]).toEqual(['draft', NOAH.translations.ko.problem, { ...all('generated'), [FAILED_AT]: 'failed' }, SEEN]);
    expect(s.warns().filter(w => w.msg !== 'brief drawing failed')).toEqual([{ code: 'unexpected', msg: 'scenario reload failed' }]);
    expect(s.logs()).not.toContain('SENTINEL_');
    // the second press sends what the admin saw, so the unconfirmed picture is stored too and nothing seen is drawn again
    at.broken = false; at.up = false;
    const again = await s.saved(s.req('PUT', `/${r.id}`, r));
    expect([outcomes(again), s.slots()]).toEqual([{ [FAILED_AT]: 'failed' }, SEEN]);
  });
  it('a read that fails before the generation is an error, as before', async () => {
    const s = await setup({ unread: () => true });
    expect([(await s.req('POST', '', NOAH)).statusCode, s.reqs]).toEqual([500, []]);
  });
});

describe('what a save leaves alone (box 4)', () => {
  it('a removed slot, a drawn slot and a stale drawn slot are stored as sent, without a call', async () => {
    const stale = { spec: OLD, source: { problem: 'an older text' } }, drawn = { spec: OLD, source: source('en solution') as { problem: string; student_solution: string } };
    const s = await setup(), { id } = await s.create(edit('en', { problem_drawing: stale, solution_drawing: drawn }, edit('ko', { problem_drawing: { removed: true } })));
    expect(s.asked()).toEqual(['ko solution']);
    expect(s.slots()).toEqual({ 'ko problem': { removed: true }, 'ko solution': { spec: DRAWN, source: source('ko solution') }, 'en problem': stale, 'en solution': drawn });
    const again = await s.saved(s.req('PUT', `/${id}`, (await s.req('GET', `/${id}`)).json()));   // the wizard sends back what it loaded
    expect([again.brief_drawings, s.reqs.length]).toEqual([[], 1]);
    expect(s.slots()['ko problem']).toEqual({ removed: true });
  });
});

// An editor opened before the deploy sends no slot keys and publishes right after the save: it can neither show new pictures nor stop for them.
describe('a save fills only the slots whose key was in the body (F5)', () => {
  /** NOAH as raw JSON without the keys of the given slots. */
  const without = (...missing: string[]) => {
    const body = structuredClone(NOAH) as Row;
    for (const at of missing) { const [lang, kind] = at.split(' '); delete body.translations[lang][`${kind}_drawing`]; }
    return body;
  };
  const NONE = Object.fromEntries(SLOTS.map(at => [at, null]));
  it.each(['POST', 'PUT'] as const)('%s without the keys, then publish: published as text only, no call, nothing filled or reported', async method => {
    const s = await setup();
    const put = method === 'PUT' ? (await s.create()).id : undefined, before = { reqs: s.reqs.length, fills: s.fills.length };
    const r = put ? await s.saved(s.req('PUT', `/${put}`, without(...SLOTS))) : await s.create(without(...SLOTS));
    expect([r.brief_drawings, r.translations.ko.problem_drawing, s.reqs.length, s.fills.length]).toEqual([[], null, before.reqs, before.fills]);
    const pub = await s.req('POST', `/${r.id}/publish`, { confirmed: ['m1', 'm2', 'm3', 'm4'] });
    expect([pub.statusCode, pub.json().status, s.slots(), s.reqs.length]).toEqual([200, 'published', NONE, before.reqs]);
  });
  it.each(['POST', 'PUT'] as const)('%s with some keys: only the empty slots that were sent are filled and reported', async method => {
    const s = await setup({ reply: (_, n) => { if (method === 'PUT' && n <= 4) throw new Error('setup'); return JSON.stringify(DRAWN); } });
    const body = without('ko solution', 'en problem'), id = method === 'PUT' ? (await s.create()).id : undefined, before = s.reqs.length;
    const r = id ? await s.saved(s.req('PUT', `/${id}`, body)) : await s.create(body);
    expect([outcomes(r), s.reqs.slice(before).map(where).sort()]).toEqual([{ 'ko problem': 'generated', 'en solution': 'generated' }, ['en solution', 'ko problem']]);
    expect(s.slots()).toEqual({ ...NONE, ...Object.fromEntries(['ko problem', 'en solution'].map(at => [at, { spec: DRAWN, source: source(at) }])) });
  });
  it('text over the cap in a slot whose key is missing is not reported', async () => {
    const s = await setup(), body = without('ko problem', 'ko solution');
    body.translations.ko.problem = 'x'.repeat(2001);
    expect(outcomes(await s.create(body))).toEqual({ 'en problem': 'generated', 'en solution': 'generated' });
  });
});

describe('only public text reaches the model (box 9)', () => {
  it('markers in internal.*, misconceptions, aha, t1, situation and the other fields appear in no request', async () => {
    const body = structuredClone(NOAH);
    Object.assign(body.internal, { goal: 'MARKER_goal', baseline: 'MARKER_baseline', drawing: 'MARKER_drawing' });
    for (const lang of ['ko', 'en'] as const) {
      const t = body.translations[lang];
      for (const k of ['name', 'description', 'chars', 'greet', 'aha', 't1', 't2', 't3', 'situation'] as const) t[k] = `MARKER_${k}`;
      t.confused = ['MARKER_confused'];
      for (const m of t.misconceptions) Object.assign(m, { desc: 'MARKER_desc', kw: 'MARKER_kw' });
    }
    const s = await setup();
    await s.create(body);
    expect(s.reqs).toHaveLength(4);
    expect(JSON.stringify(s.reqs.map(r => [r.system, r.messages, r.context]))).not.toContain('MARKER_');
  });
});

describe('overlapping work', () => {
  const CHANGED = edit('ko', { problem: '리본 7 m와 65 m 중 어느 것이 더 길까요?' });
  /** Save A holds its four calls while `during` runs; returns A's response. */
  async function held(reply: Reply, during: (s: Awaited<ReturnType<typeof setup>>, id: string) => Promise<unknown>) {
    const g = gate();
    let holding = false;
    const s = await setup({ reply: async (at, n, req) => { if (n <= 4) throw new Error('setup'); if (holding) { await g.opened; return JSON.stringify(OLD); } return reply(at, n, req); } });
    const { id } = await s.create();
    holding = true;
    const a = s.saved(s.req('PUT', `/${id}`, NOAH));
    await vi.waitFor(() => expect(s.reqs).toHaveLength(8));
    holding = false;
    await during(s, id);
    g.open();
    return { s, a: await a };
  }
  it('a later save changes the Korean problem and gets no picture for it: A stores nothing over it and reports failed', async () => {
    const { s, a } = await held(() => { throw new Error('x'); }, (s, id) => s.saved(s.req('PUT', `/${id}`, CHANGED)));
    expect([a.translations.ko.problem, s.t.scenario_translations.find(x => x.lang === 'ko')!.problem]).toEqual([CHANGED.translations.ko.problem, CHANGED.translations.ko.problem]);
    expect([s.slots()['ko problem'], s.slots()['ko solution']]).toEqual([null, null]);
    expect(outcomes(a)).toEqual({ 'ko problem': 'failed', 'ko solution': 'failed', 'en problem': 'generated', 'en solution': 'generated' });
  });
  it('a later save stored its own pictures: they stay, and A reports them as generated because its admin has not seen them', async () => {
    const { s, a } = await held(draw, (s, id) => s.saved(s.req('PUT', `/${id}`, CHANGED)));
    expect(s.slots()).toEqual(Object.fromEntries(SLOTS.map(at => [at, { spec: DRAWN, source: source(at, CHANGED) }])));
    expect(outcomes(a)).toEqual(all('generated'));
  });
  it('a publish that finishes while A generates: no picture is added to the published scenario', async () => {
    const { s, a } = await held(draw, async (s, id) => expect((await s.req('POST', `/${id}/publish`, { confirmed: ['m1', 'm2', 'm3', 'm4'] })).statusCode).toBe(200));
    expect(outcomes(a)).toEqual(all('failed'));
    expect([s.t.scenarios[0].status, s.slots()]).toEqual(['published', Object.fromEntries(SLOTS.map(at => [at, null]))]);
  });
  it('the browser goes away: the calls are cut and nothing is stored afterwards, not even a picture that still arrives', async () => {
    const g = gate(), s = await setup({ reply: async () => { await g.opened; return JSON.stringify(DRAWN); } }), ac = new AbortController();
    await s.app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const gone = fetch(`http://127.0.0.1:${(s.app.server.address() as AddressInfo).port}/api/admin/scenarios`,
        { method: 'POST', headers: { 'content-type': 'application/json', cookie: 'remath_admin=adm' }, body: JSON.stringify(NOAH), signal: ac.signal }).catch(() => 'gone');
      await vi.waitFor(() => expect(s.reqs).toHaveLength(4));
      ac.abort();
      expect(await gone).toBe('gone');
      await vi.waitFor(() => expect(s.reqs.every(r => r.signal!.aborted)).toBe(true));
      g.open();
      await vi.waitFor(() => expect(s.calls.filter(c => c === 'select scenarios')).toHaveLength(2));   // the handler reached its final reload
      expect([s.fills, s.t.scenario_translations.map(x => x.problem)]).toEqual([[], [NOAH.translations.ko.problem, NOAH.translations.en.problem]]);
    } finally { await s.app.close(); }
  });
});
