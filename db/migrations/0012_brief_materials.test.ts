// 0012_brief_materials.sql on PGlite after 0001–0011 (#213, ADR-0008). Each language edition gains one jsonb list, brief_materials ('[]' by default).
// scenarios_public appends it (still security_invoker) and save_scenario (same signature) writes it. The item rules are the shared schema's, not the database's.
// A scenario is saved, published, assigned and read through teacher_scenarios before 0012, so the replace runs on a used view.
import { readdirSync, readFileSync } from 'node:fs';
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
const SAVE = 'save_scenario(uuid, text, jsonb)';
const BEFORE = ['id', 'slug', 'status', 'lang', 'student_prefix', 'mentor_prefix', 'grade', 'classification',
  'name', 'description', 'problem', 'chars', 'greet', 'elicit', 'created_at', 'updated_at', 'situation', 'student_solution',
  'problem_drawing', 'solution_drawing'];
const SERVER_ONLY = ['internal', 'compiled_prompt', 'misconceptions', 'aha', 't1', 't2', 't3', 'confused'];

const KO = [{ kind: 'image', section: 'problem', url: 'https://example.org/ko.png', text: '막대 "둘"' }, { kind: 'video', section: 'situation', url: 'https://youtu.be/dQw4w9WgXcQ', text: '' }];
const EN = [{ kind: 'image', section: 'solution', url: 'https://example.org/en.png', text: 'Two bars' }];
const tr = (name: string, pub: object) => ({ name, description: '', problem: `${name}?`, chars: '', greet: '', aha: '', t1: '', t2: '', t3: '',
  confused: [], elicit: [], misconceptions: [], situation: '', student_solution: '', ...pub });
const input = (ko: object, en: object, lang = 'ko') => ({ lang, student_prefix: '', mentor_prefix: '', grade: '4',
  internal: { misconceptions: [] }, classification: { leverage: [], object: [] }, translations: { ko: tr('노아', ko), en: tr('Noah', en) } });
const save = (id: string, slug: string | null, body: unknown) =>
  one<{ ok: boolean }>(`select save_scenario($1, $2, $3) as ok`, [id, slug, JSON.stringify(body)]).then(r => r.ok);
const publish = async (id: string) => {
  const { at } = await one<{ at: string }>(`select updated_at::text as at from scenarios where id = $1`, [id]);
  expect((await one<{ ok: boolean }>(`select publish_scenario($1, $2, '{"student":"s","analysis":null,"mentor":"m"}') as ok`, [id, at])).ok).toBe(true);
};
const lists = async (id: string) => Object.fromEntries((await rows<{ lang: string; m: unknown }>(
  `select lang, brief_materials m from scenario_translations where scenario_id = $1`, [id])).map(r => [r.lang, r.m]));
const teacherRow = async (id: string) => (await rows(`select * from teacher_scenarios($1)`, [tch])).find(r => r.id === id)!;
const assign = (id: string) => db.query(`insert into group_scenarios (group_id, scenario_id) values ($1, $2)`, [grp, id]);
const uuid = () => crypto.randomUUID();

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
  for (const f of readdirSync(import.meta.dirname).filter(f => /^\d{4}_.*\.sql$/.test(f) && f < '0012').sort()) await db.exec(file(f));
  tch = (await one<{ id: string }>(`insert into users (nickname, password_hash) values ('kim', 'H') returning id`)).id;
  grp = (await one<{ id: string }>(`insert into groups (name) values ('g') returning id`)).id;
  await db.query(`insert into group_members (group_id, user_id) values ($1, $2)`, [grp, tch]);
  expect(await save(old, 'before-0012', input({}, {}))).toBe(true);
  await publish(old);
  await assign(old);
  expect(Object.keys(await teacherRow(old))).toEqual(BEFORE);
  sql = file('0012_brief_materials.sql');
  await db.exec(sql);
}, 60_000);

describe('apply', () => {
  it('records itself after 0011 and refuses a second run', async () => {
    expect((await rows<{ version: string }>('select version from schema_migrations order by version')).map(r => r.version).slice(-2)).toEqual(['0011', '0012']);
    await expect(db.exec(sql)).rejects.toThrow(/migration 0012 already applied/);
  });
  it('is a single psql file: no transaction control; asks PostgREST to reload its schema cache, then records itself last', () => {
    const code = sql.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(code.trimEnd()).toMatch(/;\s*notify pgrst, 'reload schema';\s*insert into schema_migrations \(version, name\) values \('0012', 'brief_materials'\);$/);
  });
});

describe('scenario_translations.brief_materials', () => {
  it('is a required jsonb column that defaults to an empty list; the rows written before 0012 read []', async () => {
    expect(await rows(`select data_type, is_nullable, column_default from information_schema.columns where table_name = 'scenario_translations' and column_name = 'brief_materials'`))
      .toEqual([{ data_type: 'jsonb', is_nullable: 'NO', column_default: `'[]'::jsonb` }]);
    expect(await lists(old)).toEqual({ ko: [], en: [] });
  });
  it('takes only a JSON array', async () => {
    for (const v of ['{}', '"x"', 'null', '1'])
      await expect(db.query(`update scenario_translations set brief_materials = $1::jsonb where scenario_id = $2`, [v, old]), v).rejects.toThrow(/check constraint/);
  });
});

describe('scenarios_public (ADR-0003 rule 4)', () => {
  it('is still security_invoker and has the 20 earlier columns in order, then the list', async () => {
    expect((await one<{ o: string[] }>(`select reloptions as o from pg_class where oid = 'scenarios_public'::regclass`)).o).toEqual(['security_invoker=true']);
    expect((await rows<{ c: string }>(`select column_name as c from information_schema.columns where table_name = 'scenarios_public' order by ordinal_position`))
      .map(r => r.c)).toEqual([...BEFORE, 'brief_materials']);
  });
  it('teacher_scenarios, already called before 0012, now returns exactly those columns, an empty list and no server-only column', async () => {
    const row = await teacherRow(old);
    expect(Object.keys(row)).toEqual([...BEFORE, 'brief_materials']);
    expect(row.brief_materials).toEqual([]);
    for (const col of SERVER_ONLY) expect(row).not.toHaveProperty(col);
  });
  it('anon and authenticated are denied the view; service_role reads it', async () => {
    for (const role of ['anon', 'authenticated']) await expect(asRole(role, () => db.exec('select * from scenarios_public')), role).rejects.toThrow(/permission denied/);
    await asRole('service_role', () => db.exec('select * from scenarios_public'));
  });
});

describe('save_scenario', () => {
  it('exists once with the same signature, runs as the caller, and only service_role can execute it', async () => {
    expect(await rows(`select oid::regprocedure::text as f, prosecdef, proconfig from pg_proc where pronamespace = 'public'::regnamespace and proname = 'save_scenario'`))
      .toEqual([{ f: 'save_scenario(uuid,text,jsonb)', prosecdef: false, proconfig: ['search_path=public'] }]);
    expect(await rows(`select 1 from pg_proc, aclexplode(proacl) a where oid = $1::regprocedure and a.grantee = 0`, [SAVE])).toEqual([]);
    for (const [role, x] of [['anon', false], ['authenticated', false], ['service_role', true]] as const)
      expect(await one(`select has_function_privilege($1, $2, 'execute') as x`, [role, SAVE]), role).toEqual({ x });
  });
  it('stores the list of each edition as sent; the teacher row carries the active edition only', async () => {
    const id = uuid();
    expect(await save(id, 'lists', input({ brief_materials: KO }, { brief_materials: EN }))).toBe(true);
    expect(await lists(id)).toEqual({ ko: KO, en: EN });
    await publish(id);
    await assign(id);
    expect(await teacherRow(id)).toMatchObject({ lang: 'ko', brief_materials: KO });
    expect(await save(id, null, input({ brief_materials: KO }, { brief_materials: EN }, 'en'))).toBe(true);
    await publish(id);
    expect(await teacherRow(id)).toMatchObject({ lang: 'en', brief_materials: EN });
  });
  it('a body without the key and a body with JSON null both store [], also over a stored list', async () => {
    for (const [slug, empty] of [['no-key', {}], ['json-null', { brief_materials: null }]] as const) {
      const id = uuid();
      expect(await save(id, slug, input(empty, empty))).toBe(true);
      expect(await lists(id), slug).toEqual({ ko: [], en: [] });
      expect(await save(id, null, input({ brief_materials: KO }, { brief_materials: EN }))).toBe(true);
      expect(await save(id, null, input(empty, empty))).toBe(true);
      expect(await lists(id), `${slug} over a list`).toEqual({ ko: [], en: [] });
    }
  });
  it('still writes every column of 0011', async () => {
    const id = uuid(), slot = { spec: { v: 1 }, source: { problem: 'P' } };
    const ko = { description: 'd', problem: 'P', chars: 'c', greet: 'g', aha: 'a', t1: '1', t2: '2', t3: '3', confused: ['x'], elicit: ['e'], misconceptions: [{ kw: 'k', h: 'h', c: 'c' }],
      situation: 's', student_solution: 'S', problem_drawing: slot, solution_drawing: { removed: true }, brief_materials: KO };
    expect(await save(id, 'all-columns', input({}, {}))).toBe(true);
    expect(await save(id, null, input(ko, {}))).toBe(true);
    expect(await one(`select * from scenario_translations where scenario_id = $1 and lang = 'ko'`, [id])).toMatchObject(ko);
    expect(await save(uuid(), null, input(ko, {}))).toBe(false);
  });
});
