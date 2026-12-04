// ADR-0003: the teacher response type is the column set of scenarios_public. All migrations run on PGlite; the view's columns
// and a teacher_scenarios row must have exactly the keys of ScenarioPublic, so a column added to one side fails here (#110).
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { ScenarioPublic } from '@remath/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const pg = new PGlite();
beforeAll(async () => {
  await pg.exec('create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;');
  const dir = new URL('../../db/migrations/', import.meta.url);
  for (const f of readdirSync(dir).filter(f => /^\d{4}_.*\.sql$/.test(f)).sort()) await pg.exec(readFileSync(new URL(f, dir), 'utf8'));
}, 60_000);
afterAll(() => pg.close());

const KEYS = Object.keys(ScenarioPublic.shape).sort();

describe('scenarios_public = ScenarioPublic (ADR-0003)', () => {
  it('the view has exactly the keys of ScenarioPublic', async () => {
    const cols = (await pg.query<{ c: string }>(`select column_name c from information_schema.columns where table_name = 'scenarios_public'`)).rows.map(r => r.c);
    expect(cols.sort()).toEqual(KEYS);
  });

  it('a teacher_scenarios row has exactly those keys', async () => {
    const tch = (await pg.query<{ id: string }>(`insert into users (nickname, password_hash) values ('kim', 'H') returning id`)).rows[0].id;
    const grp = (await pg.query<{ id: string }>(`insert into groups (name) values ('g') returning id`)).rows[0].id;
    const sc = (await pg.query<{ id: string }>(`insert into scenarios (slug, status, compiled_prompt) values ('s', 'published', '{}') returning id`)).rows[0].id;
    await pg.query(`insert into scenario_translations (scenario_id, lang) values ($1, 'ko'), ($1, 'en')`, [sc]);
    await pg.query(`insert into group_members (group_id, user_id) values ($1, $2)`, [grp, tch]);
    await pg.query(`insert into group_scenarios (group_id, scenario_id) values ($1, $2)`, [grp, sc]);
    const rows = (await pg.query<Record<string, unknown>>(`select * from teacher_scenarios($1)`, [tch])).rows;
    expect(rows).toHaveLength(1);
    expect(Object.keys(rows[0]).sort()).toEqual(KEYS);
  });
});
