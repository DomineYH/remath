// T-3: 0009_public_fields.sql on PGlite after 0001–0008 (#110). Each language edition gains two public texts, situation and
// student_solution; scenarios_public appends them (still security_invoker) and save_scenario (same signature as 0004) writes them.
// A scenario is saved, published, assigned and read through teacher_scenarios before 0009, so the replace runs on a used view.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');
const sql = file('0009_public_fields.sql');
const db = new PGlite();
const rows = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await db.query<T>(q, p)).rows;
const one = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await rows<T>(q, p))[0];
const asRole = async (role: string, fn: () => Promise<unknown>) => {
  await db.exec(`set role ${role}`);
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const SAVE = 'save_scenario(uuid, text, jsonb)';
const VIEW_COLUMNS = ['id', 'slug', 'status', 'lang', 'student_prefix', 'mentor_prefix', 'grade', 'classification',
  'name', 'description', 'problem', 'chars', 'greet', 'elicit', 'created_at', 'updated_at', 'situation', 'student_solution'];
const SERVER_ONLY = ['internal', 'compiled_prompt', 'misconceptions', 'aha', 't1', 't2', 't3', 'confused'];

type Pub = { situation?: string; student_solution?: string };
const tr = (name: string, pub: Pub = {}) => ({ name, description: `${name} desc`, problem: `${name}?`, chars: '', greet: '', aha: '',
  t1: '', t2: '', t3: '', confused: [], elicit: [], misconceptions: [], ...pub });
const input = (ko: Pub, en: Pub, o: { lang?: string; baseline?: string } = {}) => ({ lang: o.lang ?? 'ko', student_prefix: '', mentor_prefix: '',
  grade: '4', internal: { misconceptions: [], baseline: o.baseline ?? '' }, classification: { leverage: [], object: [] },
  translations: { ko: tr('노아', ko), en: tr('Noah', en) } });
const save = (id: string, slug: string | null, body: unknown) =>
  one<{ ok: boolean }>(`select save_scenario($1, $2, $3) as ok`, [id, slug, JSON.stringify(body)]).then(r => r.ok);
const publish = (id: string, at: string) =>
  one<{ ok: boolean }>(`select publish_scenario($1, $2, '{"student":"s","analysis":null,"mentor":"m"}') as ok`, [id, at]).then(r => r.ok);
const state = (id: string) => one<{ status: string; compiled: unknown; at: string }>(
  `select status, compiled_prompt as compiled, updated_at::text as at from scenarios where id = $1`, [id]);
const pubTexts = (id: string) => rows<{ lang: string; situation: string; student_solution: string }>(
  `select lang, situation, student_solution from scenario_translations where scenario_id = $1 order by lang`, [id]);
const teacherRow = async (id: string) => (await rows(`select * from teacher_scenarios($1)`, [tch])).find(r => r.id === id);
const assign = (id: string) => db.query(`insert into group_scenarios (group_id, scenario_id) values ($1, $2)`, [grp, id]);
// PGlite's clock moves in 1 ms steps, so a write right after another can keep the same updated_at: clockPast waits it out (#114).
const clockPast = async (at: string) => {
  const start = Date.now();
  while (!(await one<{ past: boolean }>(`select clock_timestamp() > $1::timestamptz as past`, [at])).past)
    if (Date.now() - start > 100) throw new Error(`DB clock still not past ${at} after 100 ms`);
};
const uuid = () => crypto.randomUUID();

let tch: string, grp: string;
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
    '0006_login_limits.sql', '0007_drawing_role.sql', '0008_turn_drawing.sql']) await db.exec(file(f));
  tch = (await one<{ id: string }>(`insert into users (nickname, password_hash) values ('kim', 'H') returning id`)).id;
  grp = (await one<{ id: string }>(`insert into groups (name) values ('g') returning id`)).id;
  await db.query(`insert into group_members (group_id, user_id) values ($1, $2)`, [grp, tch]);
  expect(await save(old, 'before-0009', input({}, {}))).toBe(true);
  expect(await publish(old, (await state(old)).at)).toBe(true);
  await assign(old);
  expect(Object.keys((await teacherRow(old))!)).toHaveLength(16);
  await db.exec(sql);
}, 60_000);

describe('M1 apply (D-15)', () => {
  it('records itself after 0008 and refuses a second run', async () => {
    expect((await rows<{ version: string }>('select version from schema_migrations order by version')).map(r => r.version))
      .toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009']);
    await expect(db.exec(sql)).rejects.toThrow(/migration 0009 already applied/);
  });
  it('is a single psql file: no transaction control; asks PostgREST to reload its schema cache, then records itself last', () => {
    const code = sql.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(code.trimEnd()).toMatch(/;\s*notify pgrst, 'reload schema';\s*insert into schema_migrations \(version, name\) values \('0009', 'public_fields'\);$/);
  });
});

describe('M2 scenario_translations.situation / student_solution', () => {
  it('are NOT NULL text columns with default \'\'; the rows written before 0009 read \'\'', async () => {
    expect(await rows(`select column_name, data_type, is_nullable, column_default from information_schema.columns
      where table_name = 'scenario_translations' and column_name in ('situation', 'student_solution') order by column_name`))
      .toEqual(['situation', 'student_solution'].map(column_name => ({ column_name, data_type: 'text', is_nullable: 'NO', column_default: "''::text" })));
    expect(await pubTexts(old)).toEqual([{ lang: 'en', situation: '', student_solution: '' }, { lang: 'ko', situation: '', student_solution: '' }]);
  });
});

describe('M3 scenarios_public (ADR-0003 rule 4)', () => {
  it('is still security_invoker and has the 16 earlier columns in order, then the two public texts', async () => {
    expect((await one<{ o: string[] }>(`select reloptions as o from pg_class where oid = 'scenarios_public'::regclass`)).o).toEqual(['security_invoker=true']);
    expect((await rows<{ c: string }>(`select column_name as c from information_schema.columns where table_name = 'scenarios_public' order by ordinal_position`))
      .map(r => r.c)).toEqual(VIEW_COLUMNS);
  });
  it('teacher_scenarios, already called before 0009, now returns exactly those columns and no server-only one', async () => {
    const row = (await teacherRow(old))!;
    expect(Object.keys(row)).toEqual(VIEW_COLUMNS);
    for (const col of SERVER_ONLY) expect(row).not.toHaveProperty(col);
    expect(row).toMatchObject({ situation: '', student_solution: '' });
  });
  it('anon and authenticated are denied the view and teacher_scenarios', async () => {
    for (const role of ['anon', 'authenticated']) {
      for (const q of ['select * from scenarios_public', `select * from teacher_scenarios('${tch}')`]) {
        await expect(asRole(role, () => db.exec(q)), `${role}: ${q}`).rejects.toThrow(/permission denied/);
      }
    }
  });
});

describe('M4 save_scenario privileges', () => {
  it('is still the one 0004-signature function, running as the caller with a fixed search_path', async () => {
    expect(await rows(`select oid::regprocedure::text as f from pg_proc where pronamespace = 'public'::regnamespace and proname = 'save_scenario'`))
      .toEqual([{ f: 'save_scenario(uuid,text,jsonb)' }]);
    expect(await rows(`select prosecdef, proconfig from pg_proc where oid = $1::regprocedure`, [SAVE])).toEqual([{ prosecdef: false, proconfig: ['search_path=public'] }]);
  });
  it('PUBLIC, anon and authenticated cannot execute it; service_role can', async () => {
    expect(await rows(`select 1 from pg_proc, aclexplode(proacl) a where oid = $1::regprocedure and a.grantee = 0`, [SAVE])).toEqual([]);
    for (const role of ['anon', 'authenticated']) {
      expect((await one<{ x: boolean }>(`select has_function_privilege($1, $2, 'execute') as x`, [role, SAVE])).x, role).toBe(false);
      await expect(asRole(role, () => save(uuid(), 'denied', input({}, {})))).rejects.toThrow(/permission denied/);
    }
    expect((await one<{ x: boolean }>(`select has_function_privilege('service_role', $1, 'execute') as x`, [SAVE])).x).toBe(true);
  });
});

describe('M5 round trip per language edition', () => {
  const id = uuid();
  const ko = { situation: '4학년 노아가 혼자 풀었습니다.', student_solution: '바 2개를 3조각으로.\n답: B' };
  const en = { situation: 'Noah, a 4th grader, solved it alone.', student_solution: 'Cut 2 bars into 3.\nAnswer: B' };
  it('stores different text in ko and en and reads each back unchanged', async () => {
    expect(await save(id, 'round-trip', input(ko, en))).toBe(true);
    expect(await pubTexts(id)).toEqual([{ lang: 'en', ...en }, { lang: 'ko', ...ko }]);
  });
  it('the teacher row carries the active edition; after a save that switches lang and a publish, the other one', async () => {
    expect(await publish(id, (await state(id)).at)).toBe(true);
    await assign(id);
    expect(await teacherRow(id)).toMatchObject({ lang: 'ko', ...ko });
    expect(await save(id, null, input(ko, en, { lang: 'en' }))).toBe(true);
    expect(await publish(id, (await state(id)).at)).toBe(true);
    expect(await teacherRow(id)).toMatchObject({ lang: 'en', ...en });
  });
});

describe('M6 no silent fill from internal.baseline', () => {
  it('a published scenario with only baseline written has student_solution \'\', and the baseline is in no teacher column', async () => {
    const id = uuid(), marker = 'BASELINE-MARKER 잘못된 결론';
    expect(await save(id, 'baseline-only', input({ situation: '', student_solution: '' }, { situation: '', student_solution: '' }, { baseline: marker }))).toBe(true);
    expect(await publish(id, (await state(id)).at)).toBe(true);
    await assign(id);
    const row = (await teacherRow(id))!;
    expect(row).toMatchObject({ situation: '', student_solution: '' });
    expect(JSON.stringify(row)).not.toContain('BASELINE-MARKER');
  });
});

describe('M7 input from a server that does not know the two keys', () => {
  it('create succeeds and stores \'\'; an update without the keys stores \'\' over written text', async () => {
    const id = uuid();
    const legacy = input({}, {});
    expect(Object.keys(legacy.translations.ko)).not.toContain('situation');
    expect(await save(id, 'legacy-create', legacy)).toBe(true);
    expect(await pubTexts(id)).toEqual([{ lang: 'en', situation: '', student_solution: '' }, { lang: 'ko', situation: '', student_solution: '' }]);
    expect(await save(id, null, input({ situation: 'x', student_solution: 'y' }, { situation: 'x', student_solution: 'y' }))).toBe(true);
    expect(await save(id, null, legacy)).toBe(true);
    expect(await pubTexts(id)).toEqual([{ lang: 'en', situation: '', student_solution: '' }, { lang: 'ko', situation: '', student_solution: '' }]);
  });
});

describe('M8 the 0004 behaviour is kept', () => {
  const id = uuid();
  const pub = { situation: 's', student_solution: 'a' };
  it('an update takes a published scenario back to draft with compiled_prompt null', async () => {
    expect(await save(id, 'kept', input(pub, pub))).toBe(true);
    expect(await publish(id, (await state(id)).at)).toBe(true);
    expect(await save(id, null, input(pub, pub))).toBe(true);
    expect(await state(id)).toMatchObject({ status: 'draft', compiled: null });
  });
  it('an update of an unknown id is false and creates nothing', async () => {
    const ghost = uuid();
    expect(await save(ghost, null, input(pub, pub))).toBe(false);
    expect(await rows(`select 1 from scenario_translations where scenario_id = $1`, [ghost])).toEqual([]);
  });
  it('a failing save changes nothing, the public texts included', async () => {
    expect(await publish(id, (await state(id)).at)).toBe(true);
    const before = await state(id);
    const bad = input({ situation: 'changed', student_solution: 'changed' }, { situation: 'changed', student_solution: 'changed' });
    (bad.translations.en as Record<string, unknown>).problem = null;
    await expect(save(id, null, bad)).rejects.toThrow(/null value/);
    expect(await state(id)).toEqual(before);
    expect(await pubTexts(id)).toEqual([{ lang: 'en', ...pub }, { lang: 'ko', ...pub }]);
  });
  it('a save that changes only student_solution moves updated_at, so a publish with the earlier value is false', async () => {
    const read = (await state(id)).at;
    await clockPast(read);
    expect(await save(id, null, input(pub, { ...pub, student_solution: 'b' }))).toBe(true);
    expect((await state(id)).at).not.toBe(read);
    expect(await publish(id, read)).toBe(false);
    expect(await state(id)).toMatchObject({ status: 'draft', compiled: null });
  });
});
