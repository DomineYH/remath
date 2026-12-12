// T-3: 0011_brief_drawings.sql on PGlite after 0001–0010 (#211, ADR-0007). Each language edition gains two jsonb slots, problem_drawing and
// solution_drawing: NULL (not yet) | {spec, source} | {removed: true}. scenarios_public appends only the specs (still security_invoker),
// save_scenario (same signature) writes the slots and fill_brief_drawing fills one empty slot while its text is unchanged.
// A scenario is saved, published, assigned and read through teacher_scenarios before 0011, so the replace runs on a used view.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');
const db = new PGlite();
const rows = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await db.query<T>(q, p)).rows;
const one = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await rows<T>(q, p))[0];
const asRole = async (role: string, fn: () => Promise<unknown>) => {
  await db.exec(`set role ${role}`);
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const SAVE = 'save_scenario(uuid, text, jsonb)', FILL = 'fill_brief_drawing(uuid, text, text, jsonb, boolean)';
const VIEW_COLUMNS = ['id', 'slug', 'status', 'lang', 'student_prefix', 'mentor_prefix', 'grade', 'classification',
  'name', 'description', 'problem', 'chars', 'greet', 'elicit', 'created_at', 'updated_at', 'situation', 'student_solution',
  'problem_drawing', 'solution_drawing'];
const SERVER_ONLY = ['internal', 'compiled_prompt', 'misconceptions', 'aha', 't1', 't2', 't3', 'confused'];

const spec = (text: string) => ({ v: 1, w: 200, h: 100, shapes: [{ kind: 'text', x: 10, y: 20, text }] });
type Slots = { problem_drawing?: unknown; solution_drawing?: unknown };
type Pub = Slots & { problem?: string; student_solution?: string };
const tr = (name: string, pub: Pub = {}) => ({ name, description: `${name} desc`, problem: `${name}?`, chars: '', greet: '', aha: '',
  t1: '', t2: '', t3: '', confused: [], elicit: [], misconceptions: [], situation: '', student_solution: `${name}!`, ...pub });
const input = (ko: Pub, en: Pub, lang = 'ko') => ({ lang, student_prefix: '', mentor_prefix: '', grade: '4',
  internal: { misconceptions: [] }, classification: { leverage: [], object: [] }, translations: { ko: tr('노아', ko), en: tr('Noah', en) } });
/** The slots those texts give: source = the edition's texts. */
const drawnProblem = (label: string, problem: string) => ({ spec: spec(label), source: { problem } });
const drawnSolution = (label: string, problem: string, student_solution: string) => ({ spec: spec(label), source: { problem, student_solution } });
const REMOVED = { removed: true };

const save = (id: string, slug: string | null, body: unknown) =>
  one<{ ok: boolean }>(`select save_scenario($1, $2, $3) as ok`, [id, slug, JSON.stringify(body)]).then(r => r.ok);
const publish = (id: string, at: string) =>
  one<{ ok: boolean }>(`select publish_scenario($1, $2, '{"student":"s","analysis":null,"mentor":"m"}') as ok`, [id, at]).then(r => r.ok);
const fill = (id: string, lang: string, kind: string, slot: unknown, touch?: boolean) => one<{ ok: boolean }>(touch === undefined
  ? `select fill_brief_drawing($1, $2, $3, $4) as ok` : `select fill_brief_drawing($1, $2, $3, $4, ${touch}) as ok`, [id, lang, kind, JSON.stringify(slot)]).then(r => r.ok);
const state = (id: string) => one<{ status: string; compiled: unknown; at: string }>(
  `select status, compiled_prompt as compiled, updated_at::text as at from scenarios where id = $1`, [id]);
/** {ko: {problem, solution}, en: …} and whether each is SQL NULL. */
const slots = async (id: string) => Object.fromEntries((await rows<{ lang: string; p: unknown; s: unknown; pn: boolean; sn: boolean }>(
  `select lang, problem_drawing p, solution_drawing s, problem_drawing is null pn, solution_drawing is null sn from scenario_translations where scenario_id = $1 order by lang`, [id]))
  .map(r => [r.lang, { problem: r.pn ? 'SQL NULL' : r.p, solution: r.sn ? 'SQL NULL' : r.s }]));
const EMPTY = { problem: 'SQL NULL', solution: 'SQL NULL' };
const teacherRow = async (id: string) => (await rows(`select * from teacher_scenarios($1)`, [tch])).find(r => r.id === id);
const assign = (id: string) => db.query(`insert into group_scenarios (group_id, scenario_id) values ($1, $2)`, [grp, id]);
// PGlite's clock moves in 1 ms steps, so a write right after another can keep the same updated_at: clockPast waits it out (#114).
const clockPast = async (at: string) => {
  const start = Date.now();
  while (!(await one<{ past: boolean }>(`select clock_timestamp() > $1::timestamptz as past`, [at])).past)
    if (Date.now() - start > 100) throw new Error(`DB clock still not past ${at} after 100 ms`);
};
const uuid = () => crypto.randomUUID();
const published = async (slug: string, body: unknown) => {
  const id = uuid();
  expect(await save(id, slug, body)).toBe(true);
  expect(await publish(id, (await state(id)).at)).toBe(true);
  return id;
};

let tch: string, grp: string, sql: string;
const old = uuid();
beforeAll(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  for (const f of ['0001_init.sql', '0002_auth_atomic.sql', '0003_start_session.sql', '0004_admin_atomic.sql', '0005_turn_deadline.sql',
    '0006_login_limits.sql', '0007_drawing_role.sql', '0008_turn_drawing.sql', '0009_public_fields.sql', '0010_delete_scenario.sql']) await db.exec(file(f));
  tch = (await one<{ id: string }>(`insert into users (nickname, password_hash) values ('kim', 'H') returning id`)).id;
  grp = (await one<{ id: string }>(`insert into groups (name) values ('g') returning id`)).id;
  await db.query(`insert into group_members (group_id, user_id) values ($1, $2)`, [grp, tch]);
  expect(await save(old, 'before-0011', input({}, {}))).toBe(true);
  expect(await publish(old, (await state(old)).at)).toBe(true);
  await assign(old);
  expect(Object.keys((await teacherRow(old))!)).toHaveLength(18);
  sql = file('0011_brief_drawings.sql');
  await db.exec(sql);
}, 60_000);

describe('M1 apply (D-15)', () => {
  it('records itself after 0010 and refuses a second run', async () => {
    expect((await rows<{ version: string }>('select version from schema_migrations order by version')).map(r => r.version))
      .toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010', '0011']);
    await expect(db.exec(sql)).rejects.toThrow(/migration 0011 already applied/);
  });
  it('is a single psql file: no transaction control; asks PostgREST to reload its schema cache, then records itself last', () => {
    const code = sql.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(code.trimEnd()).toMatch(/;\s*notify pgrst, 'reload schema';\s*insert into schema_migrations \(version, name\) values \('0011', 'brief_drawings'\);$/);
  });
});

describe('M2 scenario_translations.problem_drawing / solution_drawing', () => {
  it('are nullable jsonb columns with no default; the rows written before 0011 read NULL', async () => {
    expect(await rows(`select column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_name = 'scenario_translations' and column_name in ('problem_drawing', 'solution_drawing') order by column_name`))
      .toEqual(['problem_drawing', 'solution_drawing'].map(column_name => ({ column_name, data_type: 'jsonb', is_nullable: 'YES', column_default: null })));
    expect(await slots(old)).toEqual({ ko: EMPTY, en: EMPTY });
  });
  it('a JSON scalar, array or JSON null in either column violates the check, so SQL NULL is the only "not yet"', async () => {
    for (const col of ['problem_drawing', 'solution_drawing'])
      for (const v of ['null', 'true', '"x"', '[]'])
        await expect(db.query(`update scenario_translations set ${col} = $1::jsonb where scenario_id = $2`, [v, old]), `${col} ${v}`).rejects.toThrow(/check constraint/);
  });
});

describe('M3 scenarios_public (ADR-0003 rule 4)', () => {
  it('is still security_invoker and has the 18 earlier columns in order, then the two drawings', async () => {
    expect((await one<{ o: string[] }>(`select reloptions as o from pg_class where oid = 'scenarios_public'::regclass`)).o).toEqual(['security_invoker=true']);
    expect((await rows<{ c: string }>(`select column_name as c from information_schema.columns where table_name = 'scenarios_public' order by ordinal_position`))
      .map(r => r.c)).toEqual(VIEW_COLUMNS);
  });
  it('teacher_scenarios, already called before 0011, now returns exactly those columns and no server-only one', async () => {
    const row = (await teacherRow(old))!;
    expect(Object.keys(row)).toEqual(VIEW_COLUMNS);
    for (const col of SERVER_ONLY) expect(row).not.toHaveProperty(col);
    expect(row).toMatchObject({ problem_drawing: null, solution_drawing: null });
  });
  it('anon and authenticated are denied the view and teacher_scenarios', async () => {
    for (const role of ['anon', 'authenticated'])
      for (const q of ['select * from scenarios_public', `select * from teacher_scenarios('${tch}')`])
        await expect(asRole(role, () => db.exec(q)), `${role}: ${q}`).rejects.toThrow(/permission denied/);
  });
});

describe('M4 function privileges', () => {
  it('each function exists once, runs as the caller and has a fixed search_path', async () => {
    expect(await rows(`select oid::regprocedure::text as f, prosecdef, proconfig from pg_proc where pronamespace = 'public'::regnamespace and proname in ('save_scenario', 'fill_brief_drawing') order by 1`))
      .toEqual(['fill_brief_drawing(uuid,text,text,jsonb,boolean)', 'save_scenario(uuid,text,jsonb)'].map(f => ({ f, prosecdef: false, proconfig: ['search_path=public'] })));
  });
  it('PUBLIC, anon and authenticated cannot execute them; service_role can', async () => {
    for (const f of [SAVE, FILL]) {
      expect(await rows(`select 1 from pg_proc, aclexplode(proacl) a where oid = $1::regprocedure and a.grantee = 0`, [f]), f).toEqual([]);
      for (const role of ['anon', 'authenticated']) expect((await one<{ x: boolean }>(`select has_function_privilege($1, $2, 'execute') as x`, [role, f])).x, `${role} ${f}`).toBe(false);
      expect((await one<{ x: boolean }>(`select has_function_privilege('service_role', $1, 'execute') as x`, [f])).x, f).toBe(true);
    }
    for (const role of ['anon', 'authenticated']) {
      await expect(asRole(role, () => save(uuid(), 'denied', input({}, {})))).rejects.toThrow(/permission denied/);
      await expect(asRole(role, () => fill(old, 'ko', 'problem', drawnProblem('x', '노아?')))).rejects.toThrow(/permission denied/);
    }
  });
});

describe('M5 slots through save_scenario and the teacher row', () => {
  const SOURCE = 'SOURCE-MARKER';
  const koP = { spec: spec('ko problem'), source: { problem: `${SOURCE} ko` } }, koS = drawnSolution('ko solution', `${SOURCE} ko`, `${SOURCE} 답`);
  const enP = { spec: spec('en problem'), source: { problem: `${SOURCE} en` } }, enS = drawnSolution('en solution', `${SOURCE} en`, `${SOURCE} a`);
  const ko = { problem_drawing: koP, solution_drawing: koS }, en = { problem_drawing: enP, solution_drawing: enS };
  const id = uuid();
  it('a drawn slot round-trips per edition', async () => {
    expect(await save(id, 'round-trip', input(ko, en))).toBe(true);
    expect(await slots(id)).toEqual({ ko: { problem: koP, solution: koS }, en: { problem: enP, solution: enS } });
  });
  it('the teacher row carries only the specs of the active edition', async () => {
    expect(await publish(id, (await state(id)).at)).toBe(true);
    await assign(id);
    const row = await teacherRow(id);
    expect(row).toMatchObject({ lang: 'ko', problem_drawing: koP.spec, solution_drawing: koS.spec });
    expect(JSON.stringify(row)).not.toContain(SOURCE);
    expect(await save(id, null, input(ko, en, 'en'))).toBe(true);
    expect(await publish(id, (await state(id)).at)).toBe(true);
    expect(await teacherRow(id)).toMatchObject({ lang: 'en', problem_drawing: enP.spec, solution_drawing: enS.spec });
  });
  it('a removed slot and an empty slot are both NULL for the teacher, with no trace of the mark', async () => {
    expect(await save(id, null, input({ problem_drawing: REMOVED, solution_drawing: null }, en))).toBe(true);
    expect((await slots(id)).ko).toEqual({ problem: REMOVED, solution: 'SQL NULL' });
    expect(await publish(id, (await state(id)).at)).toBe(true);
    const row = await teacherRow(id);
    expect(row).toMatchObject({ problem_drawing: null, solution_drawing: null });
    expect(JSON.stringify(row)).not.toMatch(/removed|SOURCE-MARKER/);
  });
  it('a body without the keys and a body with JSON null both store SQL NULL, also over a stored picture', async () => {
    const x = uuid();
    expect(Object.keys(input({}, {}).translations.ko)).not.toContain('problem_drawing');
    for (const [slug, empty] of [['no-keys', {}], ['json-null', { problem_drawing: null, solution_drawing: null }]] as const) {
      const n = uuid();
      expect(await save(n, slug, input(empty, empty))).toBe(true);
      expect(await slots(n)).toEqual({ ko: EMPTY, en: EMPTY });
    }
    expect(await save(x, 'over-picture', input(ko, en))).toBe(true);
    expect(await save(x, null, input({}, { problem_drawing: null, solution_drawing: null }))).toBe(true);
    expect(await slots(x)).toEqual({ ko: EMPTY, en: EMPTY });
  });
});

describe('M6 the 0004 behaviour is kept', () => {
  const drawn = { problem_drawing: drawnProblem('p', '노아?') };
  it('an update takes a published scenario back to draft with compiled_prompt null; an unknown id is false', async () => {
    const id = await published('kept', input(drawn, {}));
    expect(await save(id, null, input(drawn, {}))).toBe(true);
    expect(await state(id)).toMatchObject({ status: 'draft', compiled: null });
    const ghost = uuid();
    expect(await save(ghost, null, input(drawn, {}))).toBe(false);
    expect(await rows(`select 1 from scenario_translations where scenario_id = $1`, [ghost])).toEqual([]);
  });
  it('a failing save changes nothing, the slots included', async () => {
    const id = await published('failing', input(drawn, {})), before = [await state(id), await slots(id)];
    await expect(save(id, null, input({ problem_drawing: REMOVED }, { problem_drawing: 'scalar' }))).rejects.toThrow(/check constraint/);
    expect([await state(id), await slots(id)]).toEqual(before);
  });
});

describe('M7 fill_brief_drawing on a published scenario (p_touch false, the fill command)', () => {
  const pic = drawnProblem('filled', '노아?'), sol = drawnSolution('filled s', 'Noah?', 'Noah!');
  it('writes an empty slot and leaves status, compiled_prompt and scenarios.updated_at; a second call changes nothing', async () => {
    const id = await published('fill', input({}, {})), before = await state(id);
    await clockPast(before.at);
    expect(await fill(id, 'ko', 'problem', pic)).toBe(true);
    expect(await fill(id, 'en', 'solution', sol, false)).toBe(true);
    const filled = { ko: { problem: pic, solution: 'SQL NULL' }, en: { problem: 'SQL NULL', solution: sol } };
    expect(await slots(id)).toEqual(filled);
    expect(await state(id)).toEqual(before);
    expect(before).toMatchObject({ status: 'published', compiled: { student: 's', analysis: null, mentor: 'm' } });
    expect(await fill(id, 'ko', 'problem', drawnProblem('second', '노아?'))).toBe(false);
    expect(await slots(id)).toEqual(filled);
  });
  it('is false and changes nothing on a drawn slot, a removed slot, changed text, and an unknown scenario or edition', async () => {
    const id = await published('no-fill', input({ problem_drawing: drawnProblem('mine', 'older text'), solution_drawing: REMOVED }, {}));
    const before = [await state(id), await slots(id)];
    expect(await fill(id, 'ko', 'problem', pic)).toBe(false);
    expect(await fill(id, 'ko', 'solution', drawnSolution('x', '노아?', '노아!'))).toBe(false);
    expect(await fill(id, 'en', 'problem', drawnProblem('x', 'Noah? '))).toBe(false);
    expect(await fill(id, 'en', 'solution', drawnSolution('x', 'Noah?', 'other'))).toBe(false);
    expect(await fill(id, 'en', 'solution', drawnSolution('x', 'other', 'Noah!'))).toBe(false);
    expect(await fill(uuid(), 'ko', 'problem', pic)).toBe(false);
    expect(await fill(id, 'fr', 'problem', pic)).toBe(false);
    expect([await state(id), await slots(id)]).toEqual(before);
  });
  it('an unknown kind or a slot without a spec object is 22023', async () => {
    for (const [kind, slot] of [['other', pic], ['problem', REMOVED], ['problem', { source: { problem: '노아?' } }], ['problem', { ...pic, spec: 'x' }]] as const)
      await expect(fill(old, 'ko', kind, slot), `${kind} ${JSON.stringify(slot)}`).rejects.toMatchObject({ code: '22023' });
    expect(await slots(old)).toEqual({ ko: EMPTY, en: EMPTY });
  });
});

describe('M8 fill_brief_drawing from a save (p_touch true)', () => {
  const pic = drawnProblem('filled', '노아?');
  it('is false on a published scenario: a picture nobody reviewed never lands in it', async () => {
    const id = await published('touch-published', input({}, {})), before = await state(id);
    expect(await fill(id, 'ko', 'problem', pic, true)).toBe(false);
    expect(await slots(id)).toEqual({ ko: EMPTY, en: EMPTY });
    expect(await state(id)).toEqual(before);
  });
  it('on a draft it writes and moves updated_at, so a publish reviewed before it is false; a call that writes nothing does not move it', async () => {
    const id = uuid();
    expect(await save(id, 'touch-draft', input({}, {}))).toBe(true);
    const reviewed = (await state(id)).at;
    await clockPast(reviewed);
    expect(await fill(id, 'ko', 'problem', pic, true)).toBe(true);
    const after = (await state(id)).at;
    expect(after).not.toBe(reviewed);
    expect(await publish(id, reviewed)).toBe(false);
    await clockPast(after);
    expect(await fill(id, 'ko', 'problem', pic, true)).toBe(false);
    expect(await state(id)).toEqual({ status: 'draft', compiled: null, at: after });
    expect(await publish(id, after)).toBe(true);
  });
});
