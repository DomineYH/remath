// 관리자 쓰기 라우트 (#43): 메모리 Data API 스텁으로 검수 관문·끼어들기·재설정 인수·감사를 고정한다.
// rpc 는 0002·0004·0010 SQL 과 같은 규칙을 await 없이 한 번에 적용한다(= 한 트랜잭션). SQL 자체는 db/migrations/*.test.ts(PGlite).
import { readFileSync } from 'node:fs';
import { routes, ScenarioAdmin, ScenarioInput } from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stub rows mirror untyped PostgREST JSON
type Row = Record<string, any>;
type Tables = Record<string, Row[]>;
/** maxRows = PostgREST max-rows: 한 요청이 돌려주는 행의 상한. fail = 주입할 SQLSTATE(없으면 실패 없음). */
interface Hooks { before?: (op: string, name: string) => Promise<void> | void; fail?: (op: string, name: string) => string | undefined; maxRows?: number }
const ROOT = new URL('../../../', import.meta.url);
const config = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' }, p => readFileSync(new URL(p, ROOT), 'utf8'));
const NOAH = ScenarioInput.parse(JSON.parse(readFileSync(new URL('db/seed/scenarios/noah.json', ROOT), 'utf8')));

let tick = Date.parse('2026-10-28T00:00:00Z');
const stamp = () => new Date(tick += 1000).toISOString();   // every write moves updated_at (set_updated_at)

/**
 * 임베드 select 결과 = projection.ts 의 *_SELECT 가 PostgREST 에서 받는 모양. `embeds` = `.eq('<alias>.<col>', v)` 로 건
 * 임베드 필터: PostgREST 처럼 그 별칭의 임베드 행만 거르고 부모 행은 거르지 않는다. scenarios 의 `test_sessions:sessions(count)` 는
 * select 에 있을 때만 나오고, 필터가 없으면 sessions 와 같은 전체 수다.
 */
function view(t: Tables, table: string, r: Row, cols = '', embeds: Row = {}): Row {
  const groupRef = (id: string) => { const g = t.groups.find(x => x.id === id)!; return { id: g.id, name: g.name }; };
  const count = (pred: (s: Row) => boolean) => [{ count: t.sessions.filter(pred).length }];
  const embedded = (alias: string) => (s: Row) => Object.entries(embeds).every(([k, v]) => !k.startsWith(`${alias}.`) || s[k.slice(alias.length + 1)] === v);
  if (table === 'auth_sessions') return { ...r, user: t.users.find(u => u.id === r.user_id) };
  if (table === 'scenarios') return { ...r,
    scenario_translations: t.scenario_translations.filter(x => x.scenario_id === r.id).map(({ scenario_id: _, ...x }) => x),
    group_scenarios: t.group_scenarios.filter(x => x.scenario_id === r.id).map(x => ({ groups: groupRef(x.group_id) })),
    sessions: count(s => s.scenario_id === r.id),
    ...(cols.includes('test_sessions:sessions(count)') ? { test_sessions: count(s => s.scenario_id === r.id && embedded('test_sessions')(s)) } : {}) };
  if (table === 'users') return { ...r,
    group_members: t.group_members.filter(m => m.user_id === r.id).map(m => ({ groups: { ...groupRef(m.group_id),
      group_scenarios: t.group_scenarios.filter(x => x.group_id === m.group_id).map(x => ({ scenario_id: x.scenario_id })) } })),
    sessions: count(s => s.user_id === r.id) };
  if (table === 'groups') return { ...r,
    group_members: t.group_members.filter(m => m.group_id === r.id).map(m => { const u = t.users.find(x => x.id === m.user_id)!; return { users: { id: u.id, nickname: u.nickname } }; }),
    group_scenarios: t.group_scenarios.filter(x => x.group_id === r.id).map(x => { const s = t.scenarios.find(y => y.id === x.scenario_id)!;
      return { scenarios: { id: s.id, lang: s.lang, status: s.status, scenario_translations: t.scenario_translations.filter(y => y.scenario_id === s.id) } }; }) };
  return r;
}

/** FK: users·groups·scenarios 삭제의 cascade, sessions.scenario_id 는 restrict. */
function remove(t: Tables, table: string, ids: string[]) {
  if (table === 'scenarios' && t.sessions.some(s => ids.includes(s.scenario_id))) return { code: '23503', message: 'restrict' };
  const drop = (name: string, pred: (r: Row) => boolean) => { t[name] = t[name].filter(r => !pred(r)); };
  drop(table, r => ids.includes(r.id));
  if (table === 'users') for (const n of ['sessions', 'group_members', 'auth_sessions']) drop(n, r => ids.includes(r.user_id));
  if (table === 'scenarios') for (const n of ['scenario_translations', 'group_scenarios']) drop(n, r => ids.includes(r.scenario_id));
  if (table === 'groups') for (const n of ['group_members', 'group_scenarios']) drop(n, r => ids.includes(r.group_id));
  return null;
}

function fakeDb(t: Tables, hooks: Hooks = {}, calls: { name: string; args: Row }[] = []) {
  const from = (table: string) => {
    let op = 'select', values: Row = {}, mode: 'many' | 'one' | 'maybe' = 'many', offset = 0, limit = Infinity, cols = '';
    const filters: ((r: Row) => boolean)[] = [], embeds: Row = {};
    const run = async () => {
      await hooks.before?.(op, table);
      const injected = hooks.fail?.(op, table);
      if (injected) return { data: null, error: { code: injected, message: 'injected failure' } };
      let out: Row[];
      if (op === 'insert') {
        const r: Row = { id: crypto.randomUUID(), created_at: stamp(), updated_at: stamp(), pw_updated_at: stamp(), ...values };
        if (table === 'users' && t.users.some(u => u.nickname.toLowerCase() === r.nickname.toLowerCase())) return { data: null, error: { code: '23505', message: 'dup' } };
        t[table].push(r); out = [r];
      } else {
        out = t[table].filter(r => filters.every(f => f(r)));
        if (op === 'select') out = out.slice(offset, offset + Math.min(limit, hooks.maxRows ?? Infinity));
        if (op === 'delete') { const e = remove(t, table, out.map(r => r.id)); if (e) return { data: null, error: e }; }
      }
      const data = structuredClone(out.map(r => view(t, table, r, cols, embeds)));
      const picked = mode === 'many' ? data : data[0] ?? null;
      return mode === 'one' && !picked ? { data: null, error: { code: 'PGRST116', message: 'no rows' } } : { data: picked, error: null };
    };
    const b = {
      select: (c?: string) => { cols = c ?? cols; return b; }, order: () => b, insert: (v: Row) => { op = 'insert'; values = v; return b; }, delete: () => { op = 'delete'; return b; },
      eq: (c: string, v: unknown) => { if (c.includes('.')) embeds[c] = v; else filters.push(r => r[c] === v); return b; },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return b; },
      single: () => { mode = 'one'; return b; }, maybeSingle: () => { mode = 'maybe'; return b; },
      range: (a: number, z: number) => { offset = a; limit = z - a + 1; return b; },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => run().then(ok, ko),
    };
    return b;
  };
  const RPC: Record<string, (a: Row) => unknown> = {
    change_password: a => {
      const u = t.users.find(x => x.id === a.p_user_id && (a.p_expected_hash === null || x.password_hash === a.p_expected_hash));
      if (!u) return false;
      Object.assign(u, { password_hash: a.p_new_hash, pw_updated_at: stamp() });
      t.auth_sessions = t.auth_sessions.filter(r => r.user_id !== a.p_user_id || (a.p_keep_token_hash !== null && r.token_hash === a.p_keep_token_hash));
      return true;
    },
    save_scenario: ({ p_id, p_slug, p_input: { translations, ...cols } }) => {
      if (p_slug !== null) t.scenarios.push({ id: p_id, slug: p_slug, created_at: stamp(), ...cols });
      const s = t.scenarios.find(x => x.id === p_id);
      if (!s) return false;
      Object.assign(s, cols, { status: 'draft', compiled_prompt: null, updated_at: stamp() });
      t.scenario_translations = t.scenario_translations.filter(x => x.scenario_id !== p_id);
      for (const lang of ['ko', 'en']) t.scenario_translations.push({ scenario_id: p_id, lang, ...translations[lang] });
      return true;
    },
    /** 0011: 초안의 빈 자리에, 글이 그림을 만든 글과 같을 때만. */
    fill_brief_drawing: ({ p_scenario_id, p_lang, p_kind, p_slot }) => {
      const s = t.scenarios.find(x => x.id === p_scenario_id && x.status === 'draft'), col = `${p_kind}_drawing`;
      const row = t.scenario_translations.find(x => x.scenario_id === p_scenario_id && x.lang === p_lang);
      if (!s || !row || row[col] !== null || Object.entries(p_slot.source).some(([k, v]) => row[k] !== v)) return false;
      row[col] = p_slot; s.updated_at = stamp();
      return true;
    },
    publish_scenario: a => {
      const s = t.scenarios.find(x => x.id === a.p_id && x.updated_at === a.p_expected_updated_at);
      if (!s) return false;
      Object.assign(s, { status: 'published', compiled_prompt: a.p_compiled, updated_at: stamp() });
      return true;
    },
    /** 0010: 없으면 not_found, 예비교사 세션이 있으면 blocked(아무것도 안 지움), 아니면 관리자 세션 + 시나리오(cascade). */
    delete_scenario: ({ p_id }) => {
      const s = t.scenarios.find(x => x.id === p_id);
      if (!s) return { status: 'not_found' };
      const own = t.sessions.filter(x => x.scenario_id === p_id);
      const test = own.filter(x => t.users.find(u => u.id === x.user_id)?.role === 'admin').length, teacher = own.length - test;
      if (teacher) return { status: 'blocked', teacher_session_count: teacher, test_session_count: test };
      t.sessions = t.sessions.filter(x => !own.includes(x));
      remove(t, 'scenarios', [p_id]);
      return { status: 'deleted', slug: s.slug, test_session_count: test };
    },
    set_group_links: a => {
      const members = [...new Set<string>(a.p_member_ids)], scs = [...new Set<string>(a.p_scenario_ids)];
      if (!members.every(id => t.users.some(u => u.id === id && u.role === 'teacher')) || !scs.every(id => t.scenarios.some(s => s.id === id))) throw { code: '22023', message: 'bad id' };
      if (a.p_create) t.groups.push({ id: a.p_group_id, name: a.p_name, created_at: stamp() });
      const g = t.groups.find(x => x.id === a.p_group_id);
      if (!g) return false;
      g.name = a.p_name ?? g.name;
      t.group_members = [...t.group_members.filter(m => m.group_id !== g.id), ...members.map(user_id => ({ group_id: g.id, user_id }))];
      t.group_scenarios = [...t.group_scenarios.filter(m => m.group_id !== g.id), ...scs.map(scenario_id => ({ group_id: g.id, scenario_id }))];
      return true;
    },
  };
  const rpc = async (name: string, args: Row) => {
    calls.push({ name, args });
    await hooks.before?.('rpc', name);
    const injected = hooks.fail?.('rpc', name);
    if (injected) return { data: null, error: { code: injected, message: 'injected failure' } };
    try { return { data: RPC[name](args), error: null }; } catch (e) { return { data: null, error: e }; }
  };
  return { from, rpc } as unknown as Db;
}

function gate() {
  let arrive!: () => void, release!: () => void;
  const arrived = new Promise<void>(r => { arrive = r; }), opened = new Promise<void>(r => { release = r; });
  return { arrived, release, wait: () => { arrive(); return opened; } };
}
/** arm(op, name) 다음 그 연산 하나가 gate 에서 기다린다. failing 은 주입 실패(XX000), codes 는 그 SQLSTATE 로 실패. */
function pausable() {
  let armed: { op: string; name: string; g: ReturnType<typeof gate> } | null = null;
  const failing = new Set<string>(), codes = new Map<string, string>();
  const hooks: Hooks = {
    before: (op, name) => { if (armed?.op === op && armed.name === name) { const g = armed.g; armed = null; return g.wait(); } },
    fail: (op, name) => codes.get(`${op} ${name}`) ?? (failing.has(`${op} ${name}`) ? 'XX000' : undefined),
  };
  return { hooks, failing, codes, arm: (op: string, name: string) => { const g = gate(); armed = { op, name, g }; return g; } };
}

const ADMIN = crypto.randomUUID(), T1 = crypto.randomUUID(), T2 = crypto.randomUUID();
async function setup(o: { maxRows?: number } = {}) {
  const p = pausable(), calls: { name: string; args: Row }[] = [];
  const later = new Date(Date.now() + 3600_000).toISOString();
  const t: Tables = {
    users: [
      { id: ADMIN, nickname: 'admin', role: 'admin', password_hash: 'A', pw_updated_at: stamp(), created_at: stamp() },
      { id: T1, nickname: 'kim', role: 'teacher', password_hash: 'H1', pw_updated_at: stamp(), created_at: stamp() },
      { id: T2, nickname: 'lee', role: 'teacher', password_hash: 'H2', pw_updated_at: stamp(), created_at: stamp() },
    ],
    auth_sessions: [
      { user_id: ADMIN, realm: 'admin', token_hash: sha256('adm'), expires_at: later },
      { user_id: T1, realm: 'teacher', token_hash: sha256('kim'), expires_at: later },
      { user_id: T1, realm: 'teacher', token_hash: sha256('kim2'), expires_at: later },
    ],
    scenarios: [], scenario_translations: [], groups: [], group_members: [], group_scenarios: [], sessions: [], audit_log: [],
  };
  const app = await buildApp({ db: fakeDb(t, { ...p.hooks, maxRows: o.maxRows }, calls), config });
  const req = (method: string, url: string, payload?: unknown, cookie = 'adm') =>
    app.inject({ method: method as 'GET', url, payload: payload as object, cookies: { remath_admin: cookie } });
  const actions = () => t.audit_log.map(a => a.action);
  const createScenario = async (body: unknown = NOAH) => (await req('POST', '/api/admin/scenarios', body)).json().id as string;
  return { t, p, calls, app, req, actions, createScenario };
}
const ALL = ['m1', 'm2', 'm3', 'm4'];

describe('admin realm only (C-9)', () => {
  it('every admin data route refuses a teacher cookie and no cookie with 401 before touching data', async () => {
    const s = await setup();
    const ours = routes.filter(r => /^\/api\/admin\/(scenarios|users|groups)/.test(r.path));
    expect(ours).toHaveLength(16);
    for (const r of ours) {
      const url = r.path.replace(':id', T1);
      const teacher = await s.app.inject({ method: r.method, url, cookies: { remath_teacher: 'kim' }, payload: {} });
      const none = await s.app.inject({ method: r.method, url, payload: {} });
      expect([teacher.statusCode, none.statusCode], `${r.method} ${r.path}`).toEqual([401, 401]);
    }
    expect(s.calls).toEqual([]);
  });
});

describe('admin lists are not cut at the Data API max-rows (review: unpaged reads)', () => {
  it('users, groups and scenarios lists return every row past a 2-row cap, in the stored order', async () => {
    const s = await setup({ maxRows: 2 });
    for (let i = 0; i < 3; i++) {
      s.t.users.push({ id: crypto.randomUUID(), nickname: `t${i}`, role: 'teacher', password_hash: 'H', pw_updated_at: stamp(), created_at: stamp() });
      s.t.groups.push({ id: crypto.randomUUID(), name: `g${i}`, created_at: stamp() });
      await s.createScenario();
    }
    const nicks = (await s.req('GET', '/api/admin/users')).json().map((u: Row) => u.nickname);
    expect(nicks).toEqual(['kim', 'lee', 't0', 't1', 't2']);
    expect((await s.req('GET', '/api/admin/groups')).json().map((g: Row) => g.name)).toEqual(['g0', 'g1', 'g2']);
    expect((await s.req('GET', '/api/admin/scenarios')).json()).toHaveLength(3);
  });
});

describe('scenarios', () => {
  it('create is one save_scenario call, then one fill per empty brief drawing slot (#211): 201 draft with both translations, audited with the slug', async () => {
    const s = await setup(), body = structuredClone(NOAH);
    for (const t of [body.translations.ko, body.translations.en]) Object.assign(t, { problem_drawing: null, solution_drawing: null });   // the sample has its own (#214)
    const r = await s.req('POST', '/api/admin/scenarios', body);
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ status: 'draft', translations: { ko: { name: NOAH.translations.ko.name } } });
    expect(r.json()).not.toHaveProperty('compiled_prompt');
    expect(s.calls.map(c => c.name)).toEqual(['save_scenario', 'fill_brief_drawing', 'fill_brief_drawing', 'fill_brief_drawing', 'fill_brief_drawing']);
    expect(s.t.audit_log).toEqual([expect.objectContaining({ actor_id: ADMIN, action: 'scenario.create', target: r.json().id, meta: { slug: r.json().slug } })]);
  });

  it('situation and student_solution round-trip per edition; a body without them (an older tab) stores \'\' (#110)', async () => {
    const s = await setup();
    const body = structuredClone(NOAH);
    Object.assign(body.translations.ko, { situation: '수업 상황', student_solution: '풀이 한 줄\n답: B' });
    Object.assign(body.translations.en, { situation: 'Teaching situation', student_solution: 'One step\nAnswer: B' });
    const id = await s.createScenario(body);
    const got = (await s.req('GET', `/api/admin/scenarios/${id}`)).json();
    expect(ScenarioAdmin.strict().parse(got)).toEqual(got);
    expect([got.translations.ko, got.translations.en].map(t => [t.situation, t.student_solution]))
      .toEqual([['수업 상황', '풀이 한 줄\n답: B'], ['Teaching situation', 'One step\nAnswer: B']]);
    const legacy = JSON.parse(JSON.stringify(body));
    for (const t of [legacy.translations.ko, legacy.translations.en]) { delete t.situation; delete t.student_solution; }
    expect((await s.req('PUT', `/api/admin/scenarios/${id}`, legacy)).statusCode).toBe(200);
    const after = (await s.req('GET', `/api/admin/scenarios/${id}`)).json();
    expect([after.translations.ko, after.translations.en].map(t => [t.situation, t.student_solution])).toEqual([['', ''], ['', '']]);
  });

  it('a failed save writes nothing and no audit', async () => {
    const s = await setup();
    s.p.failing.add('rpc save_scenario');
    expect((await s.req('POST', '/api/admin/scenarios', NOAH)).statusCode).toBe(500);
    expect([s.t.scenarios, s.t.scenario_translations, s.t.audit_log]).toEqual([[], [], []]);
  });

  it('publish gates: failing auto checks or fewer than 4 distinct confirmations are 422 with the ReviewResult, nothing published', async () => {
    const s = await setup();
    const empty = await s.createScenario(ScenarioInput.parse({ ...NOAH, translations: { ko: {}, en: {} }, internal: {}, }));
    const bad = await s.req('POST', `/api/admin/scenarios/${empty}/publish`, { confirmed: ALL });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toMatchObject({ code: 'review_failed', details: { publishable: false } });
    const ok = await s.createScenario();
    const three = await s.req('POST', `/api/admin/scenarios/${ok}/publish`, { confirmed: ['m1', 'm2', 'm3', 'm3'] });
    expect(three.statusCode).toBe(422);
    expect(three.json().error).toMatchObject({ code: 'review_failed', details: { publishable: true } });
    expect(s.t.scenarios.map(x => x.status)).toEqual(['draft', 'draft']);
    expect(s.actions()).toEqual(['scenario.create', 'scenario.create']);
  });

  it('a correction keyword with an empty alternative saves as a draft (201) but fails review c2 and publish is 422 (#159)', async () => {
    const s = await setup();
    const body = structuredClone(NOAH);
    body.translations[NOAH.lang].misconceptions[0].kw = 'piece|';
    const created = await s.req('POST', '/api/admin/scenarios', body);
    expect(created.statusCode).toBe(201);
    const id = created.json().id as string;
    const review = (await s.req('GET', `/api/admin/scenarios/${id}/review`)).json();
    expect([review.auto.filter((c: { status: string }) => c.status === 'fail').map((c: { id: string }) => c.id), review.publishable]).toEqual([['c2'], false]);
    const pub = await s.req('POST', `/api/admin/scenarios/${id}/publish`, { confirmed: ALL });
    expect(pub.statusCode).toBe(422);
    expect(pub.json().error).toMatchObject({ code: 'review_failed', details: { publishable: false } });
    expect(s.t.scenarios.map(x => x.status)).toEqual(['draft']);
  });

  it('a blank student solution with a Taking Over category: review c8 is info, publish is 200 and the solution stays \'\' (#202)', async () => {
    const s = await setup();
    const body = structuredClone(NOAH);
    expect(body.lang).toBe('en');
    body.translations.en.student_solution = '';
    const id = await s.createScenario(body);
    const review = (await s.req('GET', `/api/admin/scenarios/${id}/review`)).json();
    expect(review).toEqual({ auto: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'].map(c => ({ id: c, status: c === 'c8' ? 'info' : 'pass' })), publishable: true });
    const pub = await s.req('POST', `/api/admin/scenarios/${id}/publish`, { confirmed: ALL });
    expect([pub.statusCode, pub.json().status]).toEqual([200, 'published']);
    expect(s.t.scenario_translations.find(x => x.scenario_id === id && x.lang === 'en')!.student_solution).toBe('');
    const { analysis } = s.t.scenarios[0].compiled_prompt;
    expect(analysis).toContain('Taking Over boundaries:');
    expect(analysis).not.toContain("The student's solution (written by the student before the conversation");
  });

  it('publish stores the compiled prompt of what was reviewed; PUT takes it back to draft/null', async () => {
    const s = await setup();
    const id = await s.createScenario();
    const pub = await s.req('POST', `/api/admin/scenarios/${id}/publish`, { confirmed: ALL });
    expect(pub.json().status).toBe('published');
    const prompt = s.t.scenarios[0].compiled_prompt;
    expect(prompt.student).toContain(NOAH.translations[NOAH.lang].name);
    expect((await s.req('GET', `/api/admin/scenarios/${id}/prompt`)).json()).toEqual(prompt);
    expect((await s.req('PUT', `/api/admin/scenarios/${id}`, NOAH)).json().status).toBe('draft');
    expect(s.t.scenarios[0]).toMatchObject({ status: 'draft', compiled_prompt: null });
    expect(s.t.audit_log.map(a => [a.action, a.meta])).toEqual([
      ['scenario.create', { slug: pub.json().slug }], ['scenario.publish', { slug: pub.json().slug, lang: NOAH.lang }], ['scenario.update', { slug: pub.json().slug }]]);
  });

  it('a draft save landing between publish review and publish write: publish is refused 422, nothing unreviewed is published', async () => {
    const s = await setup();
    const id = await s.createScenario();
    const g = s.p.arm('rpc', 'publish_scenario');
    const publishing = s.req('POST', `/api/admin/scenarios/${id}/publish`, { confirmed: ALL });
    await g.arrived;                                          // reviewed and compiled the old content, about to write
    const broken = structuredClone(NOAH);
    broken.translations[NOAH.lang].problem = '';                // would fail c1
    expect((await s.req('PUT', `/api/admin/scenarios/${id}`, broken)).statusCode).toBe(200);
    g.release();
    const r = await publishing;
    expect(r.statusCode).toBe(422);
    expect(r.json().error).toMatchObject({ code: 'review_failed', details: { publishable: false } });   // review of the current content
    expect(s.t.scenarios[0]).toMatchObject({ status: 'draft', compiled_prompt: null });
    expect(s.actions()).toEqual(['scenario.create', 'scenario.update']);
  });

  it('a publish completing while a draft save is in flight: the save still ends as draft/null with its own translations', async () => {
    const s = await setup();
    const id = await s.createScenario();
    const g = s.p.arm('rpc', 'save_scenario');
    const changed = structuredClone(NOAH);
    changed.translations[NOAH.lang].problem = 'changed';
    const saving = s.req('PUT', `/api/admin/scenarios/${id}`, changed);
    await g.arrived;
    expect((await s.req('POST', `/api/admin/scenarios/${id}/publish`, { confirmed: ALL })).statusCode).toBe(200);
    g.release();
    expect((await saving).statusCode).toBe(200);
    expect(s.t.scenarios[0]).toMatchObject({ status: 'draft', compiled_prompt: null });
    expect(s.t.scenario_translations.find(x => x.lang === NOAH.lang)!.problem).toBe('changed');
  });

  // #181: teacher_session_count = session_count − the admin's sessions, read in the same select (test_sessions alias filtered to the actor).
  it('list and detail carry session_count and teacher_session_count: mixed 2/1, admin-only 1/0, teacher-only 1/1, empty 0/0', async () => {
    const s = await setup();
    const [mixed, adminOnly, teacherOnly, empty] = [await s.createScenario(), await s.createScenario(), await s.createScenario(), await s.createScenario()];
    const sess = (user_id: string, scenario_id: string) => s.t.sessions.push({ id: crypto.randomUUID(), user_id, scenario_id });
    sess(T1, mixed); sess(ADMIN, mixed); sess(ADMIN, adminOnly); sess(T2, teacherOnly);
    const want = { [mixed]: [2, 1], [adminOnly]: [1, 0], [teacherOnly]: [1, 1], [empty]: [0, 0] };
    const list = (await s.req('GET', '/api/admin/scenarios')).json() as Row[];
    for (const [id, [session_count, teacher_session_count]] of Object.entries(want)) {
      expect(list.find(x => x.id === id), `list ${id}`).toMatchObject({ session_count, teacher_session_count });
      expect((await s.req('GET', `/api/admin/scenarios/${id}`)).json(), `detail ${id}`).toMatchObject({ session_count, teacher_session_count });
    }
  });

  it('the update and publish read-backs count the teacher sessions the same way (2/1)', async () => {
    const s = await setup();
    const id = await s.createScenario();
    s.t.sessions.push({ id: crypto.randomUUID(), user_id: T1, scenario_id: id }, { id: crypto.randomUUID(), user_id: ADMIN, scenario_id: id });
    expect((await s.req('PUT', `/api/admin/scenarios/${id}`, NOAH)).json()).toMatchObject({ session_count: 2, teacher_session_count: 1 });
    expect((await s.req('POST', `/api/admin/scenarios/${id}/publish`, { confirmed: ALL })).json()).toMatchObject({ session_count: 2, teacher_session_count: 1 });
  });

  it('delete with teacher sessions is 409 with both counts and keeps the scenario, no audit', async () => {
    const s = await setup();
    const id = await s.createScenario();
    s.t.sessions.push({ id: crypto.randomUUID(), user_id: T1, scenario_id: id }, { id: crypto.randomUUID(), user_id: T2, scenario_id: id });
    const r = await s.req('DELETE', `/api/admin/scenarios/${id}`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error).toMatchObject({ code: 'scenario_has_sessions' });
    expect(r.json().error.details).toEqual({ session_count: 2, teacher_session_count: 2 });
    expect(s.t.scenarios).toHaveLength(1);
    expect(s.actions()).toEqual(['scenario.create']);
  });
});

// #181: DELETE /api/admin/scenarios/:id is one delete_scenario rpc (0010). The route maps its status; the SQL decides.
describe('scenario delete through delete_scenario (#181)', () => {
  async function withSessions(...owners: string[]) {
    const s = await setup();
    const id = await s.createScenario();
    const g = await s.req('POST', '/api/admin/groups', { name: 'A', member_ids: [], scenario_ids: [id] });
    for (const user_id of owners) s.t.sessions.push({ id: crypto.randomUUID(), user_id, scenario_id: id });
    s.calls.length = 0;
    return { ...s, id, slug: s.t.scenarios[0].slug as string, gid: g.json().id as string, before: structuredClone(s.t) };
  }

  it('admin test sessions only → 204: one rpc, the scenario, its sessions, translations and group link are gone; audit meta {slug, test_session_count}', async () => {
    const s = await withSessions(ADMIN, ADMIN);
    const r = await s.req('DELETE', `/api/admin/scenarios/${s.id}`);
    expect(r.statusCode).toBe(204);
    expect(s.calls).toEqual([{ name: 'delete_scenario', args: { p_id: s.id } }]);
    expect([s.t.scenarios, s.t.sessions, s.t.scenario_translations, s.t.group_scenarios]).toEqual([[], [], [], []]);
    expect(s.t.groups.map(g => g.id)).toEqual([s.gid]);
    expect(s.t.audit_log.at(-1)).toEqual(expect.objectContaining({ actor_id: ADMIN, action: 'scenario.delete', target: s.id, meta: { slug: s.slug, test_session_count: 2 } }));
  });

  it('no sessions → 204 with test_session_count 0', async () => {
    const s = await withSessions();
    expect((await s.req('DELETE', `/api/admin/scenarios/${s.id}`)).statusCode).toBe(204);
    expect(s.t.audit_log.at(-1)).toMatchObject({ action: 'scenario.delete', meta: { slug: s.slug, test_session_count: 0 } });
  });

  it('a teacher session → 409 scenario_has_sessions with session_count and teacher_session_count; nothing changes, no audit', async () => {
    const s = await withSessions(ADMIN, T1);
    const r = await s.req('DELETE', `/api/admin/scenarios/${s.id}`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.code).toBe('scenario_has_sessions');
    expect(r.json().error.details).toEqual({ session_count: 2, teacher_session_count: 1 });
    expect(s.t).toEqual(s.before);
  });

  for (const code of ['23001', '23503']) {
    it(`the rpc fails with ${code} (a session slipped in) → 409 with both counts read again after the rollback, no audit`, async () => {
      const s = await withSessions(ADMIN, T1);
      s.p.codes.set('rpc delete_scenario', code);
      const r = await s.req('DELETE', `/api/admin/scenarios/${s.id}`);
      expect(r.statusCode).toBe(409);
      expect(r.json().error.code).toBe('scenario_has_sessions');
      expect(r.json().error.details).toEqual({ session_count: 2, teacher_session_count: 1 });
      expect(s.t).toEqual(s.before);
    });
  }

  it('the rpc fails with 23001 and the scenario is gone by the re-read → still 409, with zero counts (not 404)', async () => {
    const s = await withSessions();
    s.p.codes.set('rpc delete_scenario', '23001');
    s.t.scenarios = [];
    const r = await s.req('DELETE', `/api/admin/scenarios/${s.id}`);
    expect(r.statusCode).toBe(409);
    expect(r.json().error.details).toEqual({ session_count: 0, teacher_session_count: 0 });
  });

  it('any other rpc error is 500 and is not audited', async () => {
    const s = await withSessions(ADMIN);
    s.p.failing.add('rpc delete_scenario');
    expect((await s.req('DELETE', `/api/admin/scenarios/${s.id}`)).statusCode).toBe(500);
    expect(s.t).toEqual(s.before);
  });

  it('an unknown id → 404 (the rpc says not_found); a non-uuid id → 404 without calling it', async () => {
    const s = await withSessions();
    const r = await s.req('DELETE', `/api/admin/scenarios/${crypto.randomUUID()}`);
    expect([r.statusCode, r.json().error.code]).toEqual([404, 'not_found']);
    expect(s.calls.map(c => c.name)).toEqual(['delete_scenario']);
    s.calls.length = 0;
    expect((await s.req('DELETE', '/api/admin/scenarios/not-a-uuid')).statusCode).toBe(404);
    expect(s.calls).toEqual([]);
    expect(s.t).toEqual(s.before);
  });
});

describe('users', () => {
  it('reset calls change_password(id, null, new argon2id hash, null): every login of that user ends; audit has the nickname only', async () => {
    const s = await setup();
    const r = await s.req('PUT', `/api/admin/users/${T1}/password`, { password: 'zz43reset9' });
    expect(r.statusCode).toBe(204);
    expect(s.calls).toEqual([{ name: 'change_password', args: { p_user_id: T1, p_expected_hash: null, p_new_hash: expect.stringMatching(/^\$argon2id\$/), p_keep_token_hash: null } }]);
    expect(s.t.auth_sessions.filter(x => x.user_id === T1)).toEqual([]);
    expect(s.t.audit_log).toEqual([expect.objectContaining({ action: 'user.password_reset', target: T1, meta: { nickname: 'kim' } })]);
    expect(JSON.stringify(s.t.audit_log)).not.toMatch(/zz43reset9|argon2/);
  });

  it('reset of the admin id is 404 and calls nothing', async () => {
    const s = await setup();
    expect((await s.req('PUT', `/api/admin/users/${ADMIN}/password`, { password: 'zz43reset9' })).statusCode).toBe(404);
    expect([s.calls, s.t.audit_log]).toEqual([[], []]);
  });

  it('delete cascades and is audited with nickname and session_count; a failed delete is not audited', async () => {
    const s = await setup();
    s.t.sessions.push({ id: crypto.randomUUID(), user_id: T1, scenario_id: crypto.randomUUID() });
    s.p.failing.add('delete users');
    expect((await s.req('DELETE', `/api/admin/users/${T1}`)).statusCode).toBe(500);
    expect(s.t.audit_log).toEqual([]);
    s.p.failing.clear();
    expect((await s.req('DELETE', `/api/admin/users/${T1}`)).statusCode).toBe(204);
    expect([s.t.sessions, s.t.auth_sessions.filter(x => x.user_id === T1)]).toEqual([[], []]);
    expect(s.t.audit_log).toEqual([expect.objectContaining({ action: 'user.delete', target: T1, meta: { nickname: 'kim', session_count: 1 } })]);
  });
});

describe('groups', () => {
  async function withGroup() {
    const s = await setup();
    const x = await s.createScenario(), y = await s.createScenario();
    const g = await s.req('POST', '/api/admin/groups', { name: 'A', member_ids: [T1], scenario_ids: [x] });
    s.t.audit_log = []; s.calls.length = 0;
    const links = () => ({ members: s.t.group_members.map(m => m.user_id), scenarios: s.t.group_scenarios.map(m => m.scenario_id) });
    return { ...s, x, y, gid: g.json().id as string, links };
  }

  it('create is 201 with joined members and scenarios, one set_group_links call', async () => {
    const s = await setup();
    const x = await s.createScenario();
    const r = await s.req('POST', '/api/admin/groups', { name: 'A', member_ids: [T1, T1, T2], scenario_ids: [x] });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ name: 'A', members: [{ id: T1, nickname: 'kim' }, { id: T2, nickname: 'lee' }], scenarios: [{ id: x, status: 'draft' }] });
    expect(s.calls.filter(c => c.name === 'set_group_links')).toHaveLength(1);
    expect(s.t.audit_log.at(-1)).toMatchObject({ action: 'group.create', meta: { name: 'A', member_count: 2, scenario_count: 1 } });
  });

  it('a failed replacement changes neither link set: the excluded member gains no access; no audit', async () => {
    const s = await withGroup();
    s.p.failing.add('rpc set_group_links');
    expect((await s.req('PUT', `/api/admin/groups/${s.gid}`, { name: 'B', member_ids: [T2], scenario_ids: [s.y] })).statusCode).toBe(500);
    expect(s.links()).toEqual({ members: [T1], scenarios: [s.x] });
    expect(s.t.groups[0].name).toBe('A');
    expect(s.t.audit_log).toEqual([]);
  });

  it('an admin member is 400 and nothing changes', async () => {
    const s = await withGroup();
    const r = await s.req('PUT', `/api/admin/groups/${s.gid}`, { name: 'B', member_ids: [ADMIN], scenario_ids: [s.y] });
    expect(r.statusCode).toBe(400);
    expect(r.json().error.code).toBe('validation_failed');
    expect(s.links()).toEqual({ members: [T1], scenarios: [s.x] });
    expect(s.t.audit_log).toEqual([]);
  });

  it('update replaces both sets and the name in one call and is audited; an unknown group is 404', async () => {
    const s = await withGroup();
    const r = await s.req('PUT', `/api/admin/groups/${s.gid}`, { name: 'B', member_ids: [T2], scenario_ids: [s.y] });
    expect(r.statusCode).toBe(200);
    expect(s.links()).toEqual({ members: [T2], scenarios: [s.y] });
    expect(s.calls.map(c => c.name)).toEqual(['set_group_links']);
    expect(s.t.audit_log).toEqual([expect.objectContaining({ action: 'group.update', target: s.gid, meta: { name: 'B', member_count: 1, scenario_count: 1 } })]);
    expect((await s.req('PUT', `/api/admin/groups/${crypto.randomUUID()}`, { name: 'C', member_ids: [], scenario_ids: [] })).statusCode).toBe(404);
  });
});
