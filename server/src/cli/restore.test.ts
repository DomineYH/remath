// 복구 3단계 (H-31, O-5 A, T-1 e): SQLite 백업 → COPY 텍스트 → 한 트랜잭션. PGlite 에 마이그레이션 0001~를 올려 실제로 넣어 본다.
// psql 은 얇은 전송(같은 스크립트를 stdin 으로)이라 가짜로 본다. 실 DB 는 수동(G3 6단계).
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FKS, TABLES } from '../backup.ts';
import { backupCounts, copyText, ORDER, psqlScript, restore, restoreSteps, type Step } from './restore.ts';

type Row = Record<string, unknown>;
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const T1 = '2026-10-28T03:00:00.123456+00:00', T2 = '2026-10-28T03:00:00+00:00', T3 = '2026-01-02T23:59:59.5+00:00';
const TRICKY = 'tab\there\nnew line\r\nback\\slash \\. \\N \'single\' "double" 한글 🎉\n\\.';

// SQLite 에 들어 있는 모양 그대로(JSONB = JSON 문자열, boolean = 0/1). 없는 열은 null.
const DATA: Record<string, Row[]> = {
  users: [
    { id: u(1), nickname: '관리자', password_hash: '$argon2id$v=19$m=65536,t=3,p=4$c2FsdA$aGFzaA', role: 'admin', pw_updated_at: T1, created_at: T2, updated_at: T3 },
    { id: u(2), nickname: 'Teacher\t"1"', password_hash: '$argon2id$x', role: 'teacher', pw_updated_at: T2, created_at: T2, updated_at: T2 },
  ],
  groups: [{ id: u(10), name: TRICKY, created_at: T1, updated_at: T1 }],
  group_members: [{ group_id: u(10), user_id: u(2), created_at: T1 }],
  scenarios: [
    { id: u(20), slug: 'draft', status: 'draft', lang: 'ko', student_prefix: '🙂', mentor_prefix: '', grade: '3', internal: '{"a":[1,"둘",{"b":null}],"t":"x\\ty\\\\z"}', classification: '{"leverage":[],"object":[]}', compiled_prompt: null, created_at: T1, updated_at: T3 },
    { id: u(21), slug: 'pub', status: 'published', lang: 'en', student_prefix: '', mentor_prefix: '', grade: '', internal: '{}', classification: '{"leverage":["a"],"object":["b"]}', compiled_prompt: '{"student":"s\\n","analysis":null,"mentor":"m"}', created_at: T2, updated_at: T2 },
  ],
  scenario_translations: [{ id: u(30), scenario_id: u(21), lang: 'en', name: TRICKY, description: '', problem: 'p', chars: '', greet: 'hi', aha: '', t1: '', t2: '', t3: '', confused: '["?"]', elicit: '[]', misconceptions: '[{"id":1,"text":"x"}]', created_at: T1, updated_at: T1, situation: TRICKY, student_solution: '풀이\n답: 6/10', brief_materials: '[]' }],
  group_scenarios: [{ group_id: u(10), scenario_id: u(21), created_at: T3 }],
  sessions: [
    { id: u(40), user_id: u(2), scenario_id: u(21), lang: 'en', started_at: T1, ended_at: T3, goal_reached: 1, counts: '{"a":2}', progress: '{"mis":[0,2]}', report: '{"summary":"한글\\n"}', turn_started_at: null, created_at: T1, updated_at: T3, turn_claim: null },
    { id: u(41), user_id: u(2), scenario_id: u(21), lang: 'en', started_at: T2, ended_at: null, goal_reached: 0, counts: '{}', progress: '{"mis":[]}', report: null, turn_started_at: T2, created_at: T2, updated_at: T2, turn_claim: u(99) },
  ],
  turns: [
    { id: u(50), session_id: u(40), seq: 0, speaker: 'teacher', text: TRICKY, leverage: 'a', object: null, trigger: null, created_at: T1, updated_at: T1 },
    { id: u(51), session_id: u(40), seq: 1, speaker: 'mentor', text: '', leverage: null, object: 'b', trigger: 2, created_at: T2, updated_at: T3, drawing: null },
    { id: u(52), session_id: u(40), seq: 2, speaker: 'student', text: 's', leverage: null, object: null, trigger: null, created_at: T2, updated_at: T2, drawing: '{"v":1,"w":200,"h":100,"shapes":[{"kind":"rect","x":1,"y":2,"w":3,"h":4,"fill":"gray"}]}' },
  ],
  ai_settings: [
    { role: 'student', key_source: 'own', provider: 'openai', key_masked: 'sk-…abcd', model: 'm', effort: null, key_added_at: T1, created_at: T1, updated_at: T1 },
    { role: 'mentor', key_source: 'student', provider: null, key_masked: null, model: null, effort: null, key_added_at: null, created_at: T1, updated_at: T1 },
  ],
  audit_log: [
    { id: u(60), actor_id: u(1), action: 'user.create', target: TRICKY, meta: '{"n":1.5,"s":"\\"q\\""}', created_at: T1 },
    { id: u(61), actor_id: null, action: 'admin.reset', target: null, meta: '{}', created_at: T3 },
  ],
};
const PUBLIC_TEXTS = ['situation', 'student_solution'], BRIEF_SLOTS = ['problem_drawing', 'solution_drawing'];
const TEN = ['users', 'groups', 'group_members', 'scenarios', 'scenario_translations', 'group_scenarios', 'sessions', 'turns', 'ai_settings', 'audit_log'];

/** backup.ts 와 같은 모양의 SQLite 파일. */
function sqliteFile(data: Record<string, Row[]>, skip: { table?: string; cols?: string[] } = {}) {
  const file = join(mkdtempSync(join(tmpdir(), 'restore-test-')), 'remath-20261028.sqlite');
  const sq = new Database(file);
  for (const [t, cols] of Object.entries(TABLES)) {
    if (t === skip.table && !skip.cols) continue;
    const keep = cols.filter(c => !(t === skip.table && skip.cols?.includes(c.name)));
    sq.exec(`create table "${t}" (${keep.map(c => `"${c.name}" ${c.type === 'int' || c.type === 'bool' ? 'INTEGER' : 'TEXT'}`).join(', ')})`);
    const ins = sq.prepare(`insert into "${t}" values (${keep.map(() => '?').join(', ')})`);
    for (const r of data[t] ?? []) ins.run(keep.map(c => r[c.name] ?? null));
  }
  sq.close();
  return file;
}

/** to_jsonb 로 읽은 행과 비교할 기대값: JSON 열은 값으로, boolean 은 true/false. */
const expected = (t: string) => (DATA[t] ?? []).map(r => Object.fromEntries(TABLES[t].map(c => {
  const v = r[c.name] ?? null;
  return [c.name, v === null ? null : c.type === 'json' ? JSON.parse(v as string) : c.type === 'bool' ? v === 1 : v];
})));
const sortRows = (rows: Row[]) => [...rows].sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1);

describe('restore order (T-1 e)', () => {
  it('is the H-31 order and a topological order of the FK graph', () => {
    expect(ORDER).toEqual(TEN);
    // FKS = 0001 의 FK 그래프(backup.test.ts 가 PGlite 로 맞춰 본다): 부모가 자식보다 앞
    for (const fk of FKS.filter(f => f.ref !== f.table)) expect(ORDER.indexOf(fk.ref), `${fk.table} → ${fk.ref}`).toBeLessThan(ORDER.indexOf(fk.table));
  });
});

describe('COPY text', () => {
  it('escapes backslash, tab, newline and CR; null is \\N; booleans are t/f', () => {
    expect(copyText('turns', [DATA.turns[0]])).toBe(
      `${u(50)}\t${u(40)}\t0\tteacher\ttab\\there\\nnew line\\r\\nback\\\\slash \\\\. \\\\N 'single' "double" 한글 🎉\\n\\\\.\ta\t\\N\t\\N\t${T1}\t${T1}\t\\N\n`);
    expect(copyText('sessions', [DATA.sessions[1]]).split('\t')[6]).toBe('f');
    expect(copyText('sessions', [DATA.sessions[0]]).split('\t')[6]).toBe('t');
  });
});

describe('backup file checks (before any project is created)', () => {
  it('counts rows per table', () => {
    expect(backupCounts(sqliteFile(DATA))).toEqual(Object.fromEntries(TEN.map(t => [t, DATA[t]?.length ?? 0])));
  });
  it('rejects a missing file, a non-SQLite file, a missing table or column', () => {
    const dir = mkdtempSync(join(tmpdir(), 'restore-test-'));
    writeFileSync(join(dir, 'junk.sqlite'), 'not a database at all, just text');
    expect(() => backupCounts(join(dir, 'nope.sqlite'))).toThrow();
    expect(() => backupCounts(join(dir, 'junk.sqlite'))).toThrow(/not a readable SQLite backup/);
    expect(() => backupCounts(sqliteFile(DATA, { table: 'turns' }))).toThrow(/table turns is missing/);
    expect(() => backupCounts(sqliteFile(DATA, { table: 'sessions', cols: ['turn_claim'] }))).toThrow(/sessions\.turn_claim is missing/);
  });
  it('accepts a backup made before 0008 (no turns.drawing, #118)', () => {
    expect(backupCounts(sqliteFile(DATA, { table: 'turns', cols: ['drawing'] })).turns).toBe(3);
  });
  it('accepts a backup made before 0009 (no scenario_translations.situation / student_solution, #110)', () => {
    expect(backupCounts(sqliteFile(DATA, { table: 'scenario_translations', cols: PUBLIC_TEXTS })).scenario_translations).toBe(1);
  });
  it('accepts a backup made before 0012 (no scenario_translations.brief_materials, #213)', () => {
    expect(backupCounts(sqliteFile(DATA, { table: 'scenario_translations', cols: ['brief_materials'] })).scenario_translations).toBe(1);
  });
});

describe('restore into a migrated database (PGlite, 0001~)', () => {
  const pg = new PGlite();
  const all = async (t: string) => (await pg.query<{ r: Row }>(`select to_jsonb(x) - 'key_ciphertext' r from "${t}" x`)).rows.map(x => x.r);
  /** psql 대신: 같은 단계를 한 트랜잭션에서, COPY 는 PGlite 의 /dev/blob 으로. */
  const apply = (steps: Step[]) => pg.transaction(async tx => {
    for (const s of steps) {
      if ('sql' in s) await tx.exec(s.sql);
      else await tx.query(`copy "${s.table}" (${s.cols.map(c => `"${c}"`).join(', ')}) from '/dev/blob'`, [], { blob: new Blob([s.data]) });
    }
  });
  beforeAll(async () => {
    await pg.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;');
    const dir = new URL('../../../db/migrations/', import.meta.url);
    for (const f of readdirSync(dir).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort()) await pg.exec(readFileSync(new URL(f, dir), 'utf8'));
    await pg.exec(`set timezone to 'UTC'`);   // to_jsonb 의 timestamptz = PostgREST 가 백업에 준 모양(Supabase 는 UTC)
  }, 60_000);
  beforeEach(() => pg.exec(`truncate ${TEN.join(', ')}, auth_sessions`));
  afterAll(() => pg.close());

  it('every row round-trips exactly (JSON values, timestamps, uuids, nulls, booleans, tricky text); no auth_sessions; key_ciphertext null', async () => {
    await apply(restoreSteps(sqliteFile(DATA)));
    for (const t of TEN) expect(sortRows(await all(t)), t).toEqual(sortRows(expected(t)));
    expect(await all('scenario_translations')).toMatchObject([{ situation: TRICKY, student_solution: '풀이\n답: 6/10' }]);
    expect((await pg.query('select count(*)::int n from auth_sessions')).rows).toEqual([{ n: 0 }]);
    expect((await pg.query('select count(*)::int n from ai_settings where key_ciphertext is not null')).rows).toEqual([{ n: 0 }]);
    expect((await pg.query(`select version from schema_migrations order by 1`)).rows.length).toBeGreaterThan(0);   // 마이그레이션 기록은 그대로
  });

  it('a failure in the last table leaves every table empty (one transaction)', async () => {
    await expect(apply(restoreSteps(sqliteFile({ ...DATA, audit_log: [{ ...DATA.audit_log[0], meta: 'not json' }] })))).rejects.toThrow(/json/i);
    for (const t of TEN) expect(await all(t), t).toEqual([]);
  });

  it('refuses a target that already has rows, and changes nothing', async () => {
    await apply(restoreSteps(sqliteFile(DATA)));
    await expect(apply(restoreSteps(sqliteFile(DATA)))).rejects.toThrow(/restore target is not empty: users/);
    expect(await all('turns')).toHaveLength(3);
  });

  it('a backup made before 0008 (no turns.drawing) restores every turn with drawing NULL (#118)', async () => {
    await apply(restoreSteps(sqliteFile(DATA, { table: 'turns', cols: ['drawing'] })));
    expect(sortRows(await all('turns'))).toEqual(sortRows(expected('turns').map(r => ({ ...r, drawing: null }))));
  });

  it('a backup made before 0009 restores every translation row with situation and student_solution \'\' (the column default, #110)', async () => {
    await apply(restoreSteps(sqliteFile(DATA, { table: 'scenario_translations', cols: PUBLIC_TEXTS })));
    expect(sortRows(await all('scenario_translations'))).toEqual(sortRows(expected('scenario_translations').map(r => ({ ...r, situation: '', student_solution: '' }))));
  });

  // #211: slot values as the Data API gave them to the backup. The second edition has the removed mark and an empty slot.
  const SPEC = { v: 1, w: 200, h: 100, shapes: [{ kind: 'text', x: 1.5, y: 2, text: '3/4 "컵"\\' }] };
  const SLOTS = { problem_drawing: { spec: SPEC, source: { problem: TRICKY } }, solution_drawing: { spec: SPEC, source: { problem: TRICKY, student_solution: '풀이\n답: 6/10' } } };
  const base = DATA.scenario_translations[0];
  const drawn: Record<string, Row[]> = { ...DATA, scenario_translations: [
    { ...base, problem_drawing: JSON.stringify(SLOTS.problem_drawing), solution_drawing: JSON.stringify(SLOTS.solution_drawing) },
    { ...base, id: u(31), lang: 'ko', problem_drawing: '{"removed":true}', solution_drawing: null }] };
  it('a backup with the brief drawings restores the same JSON, the removed mark and the empty slot included (#211)', async () => {
    await apply(restoreSteps(sqliteFile(drawn)));
    const got = Object.fromEntries((await all('scenario_translations')).map(r => [r.lang, [r.problem_drawing, r.solution_drawing]]));
    expect(got).toEqual({ en: [SLOTS.problem_drawing, SLOTS.solution_drawing], ko: [{ removed: true }, null] });
    expect((await pg.query(`select count(*)::int n from scenario_translations where solution_drawing is null`)).rows).toEqual([{ n: 1 }]);
  });
  it('a backup made before 0011 (without the two columns) loads every translation with NULL slots (#211)', async () => {
    const file = sqliteFile(drawn, { table: 'scenario_translations', cols: BRIEF_SLOTS });
    expect(backupCounts(file).scenario_translations).toBe(2);
    await apply(restoreSteps(file));
    expect((await pg.query(`select problem_drawing is null and solution_drawing is null as empty, name from scenario_translations`)).rows)
      .toEqual([{ empty: true, name: TRICKY }, { empty: true, name: TRICKY }]);
  });

  const MATERIALS = [{ kind: 'image', section: 'problem', url: 'https://example.org/a.png?x=1&y=2', text: TRICKY }, { kind: 'video', section: 'situation', url: 'https://youtu.be/dQw4w9WgXcQ', text: '' }];
  const attached: Record<string, Row[]> = { ...DATA, scenario_translations: [{ ...base, brief_materials: JSON.stringify(MATERIALS) }, { ...base, id: u(31), lang: 'ko' }] };
  const restoredLists = async () => Object.fromEntries((await all('scenario_translations')).map(r => [r.lang, r.brief_materials]));
  it('a backup with brief materials restores the same list per edition (#213)', async () => {
    await apply(restoreSteps(sqliteFile(attached)));
    expect(await restoredLists()).toEqual({ en: MATERIALS, ko: [] });
  });
  it('a backup made before 0012 (without the column) restores every edition with an empty list (#213)', async () => {
    await apply(restoreSteps(sqliteFile(attached, { table: 'scenario_translations', cols: ['brief_materials'] })));
    expect(await restoredLists()).toEqual({ en: [], ko: [] });
  });

  it('there are no sequences or identity columns to move forward', async () => {
    expect((await pg.query(`select count(*)::int n from information_schema.sequences where sequence_schema = 'public'`)).rows).toEqual([{ n: 0 }]);
    expect((await pg.query(`select count(*)::int n from information_schema.columns where table_schema = 'public' and is_identity = 'YES'`)).rows).toEqual([{ n: 0 }]);
  });
});

describe('psql transport', () => {
  it('sends one script on stdin: terse errors (no row values), stop on error, single transaction, \\copy per table in order', () => {
    const calls: { args: string[]; input: string }[] = [];
    const counts = restore(sqliteFile(DATA), (args, input) => { calls.push({ args, input }); });
    expect(counts.turns).toBe(3);
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(['-X', '-q', '--single-transaction', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=terse', '-f', '-']);
    const s = calls[0].input;
    expect(s).toBe(psqlScript(restoreSteps(sqliteFile(DATA))));
    expect(s.startsWith('\\encoding UTF8\n')).toBe(true);
    expect(s.match(/^\\copy "\w+" /gm)).toEqual(TEN.map(t => `\\copy "${t}" `));
    expect(s).toContain(`\\copy "turns" (${TABLES.turns.map(c => `"${c.name}"`).join(', ')}) from stdin\n${copyText('turns', DATA.turns)}\\.\n`);
    expect(s).not.toMatch(/auth_sessions"|schema_migrations"|key_ciphertext/);
  });
});
