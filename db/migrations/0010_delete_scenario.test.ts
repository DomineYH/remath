// T-3: 0010_delete_scenario.sql on PGlite after 0001–0009 (#181). delete_scenario(p_id) decides and deletes in one call:
// a scenario whose sessions are all the admin's (admin test chats, ended or not) goes with those sessions, their turns, its
// translations and group assignments; one teacher (예비교사) session blocks it and nothing changes; an unknown id is not_found.
// PGlite is one connection: the row-lock wait against a concurrent session start is reasoned (SQL comments); what runs here is the
// lock order in the function text and the FK backstop (a teacher session slipped in after the admin delete rolls everything back).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');
const sql = file('0010_delete_scenario.sql');
const db = new PGlite();
const rows = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await db.query<T>(q, p)).rows;
const one = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await rows<T>(q, p))[0];
const asRole = async (role: string, fn: () => Promise<unknown>) => {
  await db.exec(`set role ${role}`);
  try { return await fn(); } finally { await db.exec('reset role'); }
};
const DEL = 'delete_scenario(uuid)';
const uuid = () => crypto.randomUUID();

const tr = (name: string) => ({ name, description: '', problem: `${name}?`, chars: '', greet: '', aha: '', t1: '', t2: '', t3: '', confused: [], elicit: [], misconceptions: [] });
const input = { lang: 'ko', student_prefix: '', mentor_prefix: '', grade: '3', internal: { misconceptions: [] }, classification: { leverage: [], object: [] },
  translations: { ko: tr('노아'), en: tr('Noah') } };
const del = (id: string) => one<{ r: Record<string, unknown> }>(`select delete_scenario($1) as r`, [id]).then(x => x.r);

let adm: string, tch: string, grp: string;
/** A scenario saved through 0004 (row + two translations) and assigned to the group. */
const scenario = async (slug: string) => {
  const id = uuid();
  await db.query(`select save_scenario($1, $2, $3)`, [id, slug, JSON.stringify(input)]);
  await db.query(`insert into group_scenarios (group_id, scenario_id) values ($1, $2)`, [grp, id]);
  return id;
};
/** A session through 0003 start_session (greeting turn 1) plus a teacher turn 2; `ended` closes it. */
const session = async (user: string, sid: string, ended: boolean) => {
  const id = (await one<{ id: string }>(`select start_session($1, $2, 'ko', '{"mis":[]}', '{}', 'hi') as id`, [user, sid])).id;
  await db.query(`insert into turns (session_id, seq, speaker, text) values ($1, 2, 'teacher', 'q')`, [id]);
  if (ended) await db.query(`update sessions set ended_at = now() where id = $1`, [id]);
  return id;
};
/** Every row the scenario owns or is linked to, plus totals that would show a stray cascade. */
const snapshot = (sid: string) => one(`select
  (select count(*)::int from scenarios where id = $1) as scenarios,
  (select count(*)::int from scenario_translations where scenario_id = $1) as translations,
  (select count(*)::int from group_scenarios where scenario_id = $1) as group_scenarios,
  (select count(*)::int from sessions where scenario_id = $1) as sessions,
  (select count(*)::int from turns t join sessions s on s.id = t.session_id where s.scenario_id = $1) as turns,
  (select count(*)::int from sessions) as sessions_total,
  (select count(*)::int from turns) as turns_total,
  (select count(*)::int from groups) as groups_total,
  (select count(*)::int from users) as users_total`, [sid]);

beforeAll(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  for (const f of ['0001_init.sql', '0002_auth_atomic.sql', '0003_start_session.sql', '0004_admin_atomic.sql', '0005_turn_deadline.sql',
    '0006_login_limits.sql', '0007_drawing_role.sql', '0008_turn_drawing.sql', '0009_public_fields.sql']) await db.exec(file(f));
  const user = async (nick: string, role: string) =>
    (await one<{ id: string }>(`insert into users (nickname, password_hash, role) values ($1, 'h', $2) returning id`, [nick, role])).id;
  adm = await user('admin', 'admin');
  tch = await user('kim', 'teacher');
  grp = (await one<{ id: string }>(`insert into groups (name) values ('g') returning id`)).id;
  await db.query(`insert into group_members (group_id, user_id) values ($1, $2)`, [grp, tch]);
  await db.exec(sql);
}, 60_000);

describe('M1 apply (D-15)', () => {
  it('records itself after 0009 and refuses a second run', async () => {
    expect((await rows<{ version: string }>('select version from schema_migrations order by version')).map(r => r.version))
      .toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008', '0009', '0010']);
    await expect(db.exec(sql)).rejects.toThrow(/migration 0010 already applied/);
  });
  it('is a single psql file: no transaction control, no table change; asks PostgREST to reload its schema cache, then records itself last', () => {
    const code = sql.replace(/--.*$/gm, '');
    expect(code).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(code).not.toMatch(/\b(create|alter|drop)\s+table\b/i);
    expect(code.trimEnd()).toMatch(/;\s*notify pgrst, 'reload schema';\s*insert into schema_migrations \(version, name\) values \('0010', 'delete_scenario'\);$/);
  });
});

describe('M2 a scenario with only admin test sessions is deleted with them', () => {
  it('one ended and one active admin session (turns on each) → deleted with test_session_count 2; every owned row is gone, the group stays', async () => {
    const id = await scenario('admin-only');
    await session(adm, id, true);
    await session(adm, id, false);
    const before = await snapshot(id);
    expect(before).toMatchObject({ scenarios: 1, translations: 2, group_scenarios: 1, sessions: 2, turns: 4 });
    expect(await del(id)).toEqual({ status: 'deleted', slug: 'admin-only', test_session_count: 2 });
    expect(await snapshot(id)).toEqual({ ...before, scenarios: 0, translations: 0, group_scenarios: 0, sessions: 0, turns: 0,
      sessions_total: (before.sessions_total as number) - 2, turns_total: (before.turns_total as number) - 4 });
    expect(await rows(`select 1 from sessions where user_id = $1 and ended_at is null`, [adm])).toEqual([]);
    expect(await rows(`select id from groups where id = $1`, [grp])).toEqual([{ id: grp }]);
  });
  it('a scenario with no sessions → deleted with test_session_count 0', async () => {
    const id = await scenario('no-sessions');
    expect(await del(id)).toEqual({ status: 'deleted', slug: 'no-sessions', test_session_count: 0 });
    expect(await snapshot(id)).toMatchObject({ scenarios: 0, translations: 0, group_scenarios: 0 });
  });
});

describe('M3 one teacher session blocks the delete', () => {
  it('→ blocked with both counts, and every row (the admin test session and its turns included) is unchanged', async () => {
    const id = await scenario('with-teacher');
    await session(adm, id, true);
    await session(tch, id, true);
    const before = await snapshot(id);
    expect(await del(id)).toEqual({ status: 'blocked', teacher_session_count: 1, test_session_count: 1 });
    expect(await snapshot(id)).toEqual(before);
  });
  it('an active teacher session blocks too', async () => {
    const id = await scenario('teacher-active');
    const sid = await session(tch, id, false);
    const before = await snapshot(id);
    expect(await del(id)).toEqual({ status: 'blocked', teacher_session_count: 1, test_session_count: 0 });
    expect(await snapshot(id)).toEqual(before);
    await db.query(`update sessions set ended_at = now() where id = $1`, [sid]);
  });
});

describe('M4 unknown id', () => {
  it('→ not_found, and nothing changes', async () => {
    const total = await one(`select (select count(*)::int from scenarios) as s, (select count(*)::int from sessions) as x`);
    expect(await del(uuid())).toEqual({ status: 'not_found' });
    expect(await one(`select (select count(*)::int from scenarios) as s, (select count(*)::int from sessions) as x`)).toEqual(total);
  });
});

describe('M5 a teacher session that slips in after the admin sessions were deleted (FK backstop)', () => {
  it('the scenario delete fails with 23001 and the whole call rolls back: the admin session and its turns are back', async () => {
    const id = await scenario('race');
    await session(adm, id, true);
    await db.exec(`
      create function t181_slip() returns trigger language plpgsql as $$
      begin
        insert into sessions (user_id, scenario_id, lang, ended_at) values ('${tch}', '${id}', 'ko', now());
        return null;
      end $$;
      create trigger t181_slip after delete on sessions for each statement execute function t181_slip();
    `);
    const before = await snapshot(id);
    try {
      await expect(del(id)).rejects.toMatchObject({ code: '23001' });
    } finally {
      await db.exec(`drop trigger t181_slip on sessions; drop function t181_slip();`);
    }
    expect(await snapshot(id)).toEqual(before);
  });
  it('the function takes the scenario row lock first: for update, then the count, then the two deletes', async () => {
    const def = (await one<{ d: string }>(`select pg_get_functiondef($1::regprocedure) as d`, [DEL])).d.toLowerCase();
    const at = (s: string) => def.indexOf(s);
    expect(at('for update')).toBeGreaterThan(-1);
    expect(at('for update')).toBeLessThan(at('count('));
    expect(at('count(')).toBeLessThan(at('delete from sessions'));
    expect(at('delete from sessions')).toBeLessThan(at('delete from scenarios'));
  });
});

describe('M6 privileges', () => {
  it('is one function, running as the caller with a fixed search_path', async () => {
    expect(await rows(`select oid::regprocedure::text as f from pg_proc where pronamespace = 'public'::regnamespace and proname = 'delete_scenario'`))
      .toEqual([{ f: 'delete_scenario(uuid)' }]);
    expect(await rows(`select prosecdef, proconfig from pg_proc where oid = $1::regprocedure`, [DEL])).toEqual([{ prosecdef: false, proconfig: ['search_path=public'] }]);
  });
  it('PUBLIC, anon and authenticated cannot execute it; service_role can, and deletes', async () => {
    expect(await rows(`select 1 from pg_proc, aclexplode(proacl) a where oid = $1::regprocedure and a.grantee = 0`, [DEL])).toEqual([]);
    const id = await scenario('by-service-role');
    await session(adm, id, true);
    for (const role of ['anon', 'authenticated']) {
      expect((await one<{ x: boolean }>(`select has_function_privilege($1, $2, 'execute') as x`, [role, DEL])).x, role).toBe(false);
      await expect(asRole(role, () => del(id)), role).rejects.toThrow(/permission denied/);
    }
    expect(await snapshot(id)).toMatchObject({ scenarios: 1, sessions: 1 });
    expect((await one<{ x: boolean }>(`select has_function_privilege('service_role', $1, 'execute') as x`, [DEL])).x).toBe(true);
    expect(await asRole('service_role', () => del(id))).toEqual({ status: 'deleted', slug: 'by-service-role', test_session_count: 1 });
    expect(await snapshot(id)).toMatchObject({ scenarios: 0, sessions: 0, turns: 0 });
  });
});
