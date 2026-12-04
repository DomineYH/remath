// T-3: 0008_turn_drawing.sql on PGlite after 0001–0007 (#118). turns.drawing holds the drawing spec shown with a student line;
// record_turn (same signature as 0005) writes it from p_turns. Only a student row may carry one, and only a JSON object.
// The token fence and the deadline of 0003/0005 still hold.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');
const sql = file('0008_turn_drawing.sql');
const db = new PGlite();
const rows = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await db.query<T>(q, p)).rows;
const one = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await rows<T>(q, p))[0];
const FN = 'record_turn(uuid, uuid, integer, jsonb, jsonb, jsonb, boolean, timestamptz, jsonb)';
const SPEC = { v: 1, w: 200, h: 100, shapes: [{ kind: 'rect', x: 10, y: 10, w: 50, h: 30, fill: 'gray' }] };

let sid: string;
beforeAll(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  for (const f of ['0001_init.sql', '0002_auth_atomic.sql', '0003_start_session.sql', '0004_admin_atomic.sql', '0005_turn_deadline.sql', '0006_login_limits.sql', '0007_drawing_role.sql']) await db.exec(file(f));
  const u = (await one<{ id: string }>(`insert into users (nickname, password_hash) values ('kim', 'H') returning id`)).id;
  const sc = (await one<{ id: string }>(`insert into scenarios (slug) values ('s1') returning id`)).id;
  sid = (await one<{ id: string }>(`select start_session($1, $2, 'ko', '{"mis":[0]}', '{}', 'hi') as id`, [u, sc])).id;
  await db.exec(sql);
}, 60_000);

describe('M1 apply (D-15)', () => {
  it('records itself after 0007 and refuses a second run', async () => {
    expect((await rows<{ version: string }>('select version from schema_migrations order by version')).map(r => r.version))
      .toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007', '0008']);
    await expect(db.exec(sql)).rejects.toThrow(/migration 0008 already applied/);
  });
  it('is a single psql file: no transaction control, ends with its schema_migrations row', () => {
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(sql.trimEnd()).toMatch(/insert into schema_migrations \(version, name\) values \('0008', 'turn_drawing'\);$/);
  });
});

describe('M2 turns.drawing', () => {
  it('is a nullable jsonb column without a default; the greeting row written before 0008 has NULL', async () => {
    expect(await rows(`select data_type, is_nullable, column_default from information_schema.columns where table_name = 'turns' and column_name = 'drawing'`))
      .toEqual([{ data_type: 'jsonb', is_nullable: 'YES', column_default: null }]);
    expect(await rows(`select seq, speaker, drawing from turns where session_id = $1`, [sid])).toEqual([{ seq: 1, speaker: 'student', drawing: null }]);
  });
});

describe('M3 record_turn privileges', () => {
  it('is still the one 0005-signature function, running as the caller with a fixed search_path', async () => {
    expect(await rows(`select oid::regprocedure::text as f from pg_proc where pronamespace = 'public'::regnamespace and proname = 'record_turn'`))
      .toEqual([{ f: FN.replace(/, /g, ',').replace('timestamptz', 'timestamp with time zone') }]);
    expect(await rows(`select prosecdef, proconfig from pg_proc where oid = $1::regprocedure`, [FN])).toEqual([{ prosecdef: false, proconfig: ['search_path=public'] }]);
  });
  it('PUBLIC, anon and authenticated cannot execute it; service_role can', async () => {
    expect(await rows(`select 1 from pg_proc, aclexplode(proacl) a where oid = $1::regprocedure and a.grantee = 0`, [FN])).toEqual([]);
    for (const role of ['anon', 'authenticated']) expect((await one<{ x: boolean }>(`select has_function_privilege($1, $2, 'execute') as x`, [role, FN])).x, role).toBe(false);
    expect((await one<{ x: boolean }>(`select has_function_privilege('service_role', $1, 'execute') as x`, [FN])).x).toBe(true);
  });
});

// ---- record_turn writes ------------------------------------------------------------------------
const A = '0000000a-0000-4000-8000-000000000000', B = '0000000b-0000-4000-8000-000000000000';
const claim = (token: string) => one(`select claim_turn($1, $2, 120000)`, [sid, token]);
const record = (token: string, turns: Record<string, unknown>[], timeoutMs = 120_000) =>
  one<{ ok: boolean }>(`select record_turn($1, $2, $3, $4, '{"mis":[1]}', '{"Eliciting":1}', false, null, null) as ok`, [sid, token, timeoutMs, JSON.stringify(turns)]).then(r => r.ok);
const written = () => rows<{ seq: number; speaker: string; drawing: unknown; isnull: boolean }>(
  `select seq, speaker, drawing, drawing is null as isnull from turns where session_id = $1 and seq > 1 order by seq`, [sid]);
const state = () => one(`select turn_claim, counts from sessions where id = $1`, [sid]);
const reset = async () => {
  await db.query(`delete from turns where session_id = $1 and seq > 1`, [sid]);
  await db.query(`update sessions set turn_claim = null, turn_started_at = null, counts = '{}' where id = $1`, [sid]);
};
const teacher = (seq: number) => ({ seq, speaker: 'teacher', text: 'q' });

describe('M4 a drawing on the student row', () => {
  it('is stored as given; rows without the key or with JSON null store SQL NULL', async () => {
    await reset(); await claim(A);
    expect(await record(A, [teacher(2), { seq: 3, speaker: 'student', text: 's', drawing: SPEC }, teacher(4), { seq: 5, speaker: 'student', text: 's', drawing: null }])).toBe(true);
    expect(await written()).toEqual([
      { seq: 2, speaker: 'teacher', drawing: null, isnull: true }, { seq: 3, speaker: 'student', drawing: SPEC, isnull: false },
      { seq: 4, speaker: 'teacher', drawing: null, isnull: true }, { seq: 5, speaker: 'student', drawing: null, isnull: true }]);
  });
});

describe('M5 the check refuses', () => {
  for (const [what, turns] of [
    ['a drawing on a teacher row', [{ ...teacher(2), drawing: SPEC }, { seq: 3, speaker: 'student', text: 's' }]],
    ['a drawing on a mentor row', [teacher(2), { seq: 3, speaker: 'mentor', text: 'm', trigger: 1, drawing: SPEC }]],
    ['a drawing that is not an object', [teacher(2), { seq: 3, speaker: 'student', text: 's', drawing: [SPEC] }]],
    ['a drawing that is a string', [teacher(2), { seq: 3, speaker: 'student', text: 's', drawing: 'Y' }]],
  ] as const) {
    it(`${what}: raises and writes nothing (state and claim unchanged)`, async () => {
      await reset(); await claim(A);
      await expect(record(A, [...turns])).rejects.toThrow(/turns_drawing_check/);
      expect(await written()).toEqual([]);
      expect(await state()).toEqual({ turn_claim: A, counts: {} });
    });
  }
});

describe('M6 the token fence and the deadline still hold', () => {
  const turns = [teacher(2), { seq: 3, speaker: 'student', text: 's', drawing: SPEC }];
  it('in time with our token: written, claim cleared', async () => {
    await reset(); await claim(A);
    expect(await record(A, turns)).toBe(true);
    expect(await state()).toEqual({ turn_claim: null, counts: { Eliciting: 1 } });
  });
  it('past p_timeout_ms: false, nothing written, the claim stays', async () => {
    await reset(); await claim(A);
    await db.query(`update sessions set turn_started_at = now() - interval '2 seconds' where id = $1`, [sid]);
    expect(await record(A, turns, 1000)).toBe(false);
    expect(await written()).toEqual([]);
    expect(await state()).toEqual({ turn_claim: A, counts: {} });
  });
  it('a wrong token: false, nothing written', async () => {
    await reset(); await claim(B);
    expect(await record(A, turns)).toBe(false);
    expect(await written()).toEqual([]);
    expect(await state()).toEqual({ turn_claim: B, counts: {} });
  });
});
