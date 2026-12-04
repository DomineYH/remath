// T-3: 0007_drawing_role.sql on PGlite after 0001–0006 (#117). The two ai_settings checks widen to accept the fourth role
// `drawing`, as a role and as a key source. The migration inserts no row: restore runs right after migrations and refuses a
// non-empty ai_settings, so the seed adds the drawing row.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { beforeAll, describe, expect, it } from 'vitest';

const file = (name: string) => readFileSync(join(import.meta.dirname, name), 'utf8');
const sql = file('0007_drawing_role.sql');
const db = new PGlite();
const rows = async <T = Record<string, unknown>>(q: string, p?: unknown[]) => (await db.query<T>(q, p)).rows;
const CHECKS = ['ai_settings_key_source_check', 'ai_settings_provider_check', 'ai_settings_role_check'];
const checks = () => rows<{ conname: string }>(`select conname from pg_constraint where conrelid = 'ai_settings'::regclass and contype = 'c' order by conname`)
  .then(r => r.map(x => x.conname));
const settings = () => rows(`select role, key_source, provider, model, created_at from ai_settings order by role`);
let before: Record<string, unknown>[];

beforeAll(async () => {
  await db.exec(`
    create role anon nologin; create role authenticated nologin; create role service_role nologin bypassrls;
    grant usage on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  for (const f of ['0001_init.sql', '0002_auth_atomic.sql', '0003_start_session.sql', '0004_admin_atomic.sql', '0005_turn_deadline.sql', '0006_login_limits.sql']) await db.exec(file(f));
  await db.exec(`insert into ai_settings (role, key_source, provider, model) values ('student', 'own', 'openai', 'gpt-5'), ('mentor', 'student', null, 'gpt-5-mini')`);
}, 60_000);

describe('before 0007', () => {
  it('the checks carry their default names and refuse the drawing role', async () => {
    expect(await checks()).toEqual(CHECKS);
    await expect(db.query(`insert into ai_settings (role) values ('drawing')`)).rejects.toThrow(/check constraint/);
    await expect(db.query(`update ai_settings set key_source = 'drawing' where role = 'mentor'`)).rejects.toThrow(/check constraint/);
    before = await settings();
  });
});

describe('apply (D-15)', () => {
  it('records itself after 0006 and refuses a second run', async () => {
    await db.exec(sql);
    expect((await rows<{ version: string }>('select version from schema_migrations order by version')).map(r => r.version))
      .toEqual(['0001', '0002', '0003', '0004', '0005', '0006', '0007']);
    await expect(db.exec(sql)).rejects.toThrow(/migration 0007 already applied/);
  });
  it('is a single psql file: no transaction control, ends with its schema_migrations row', () => {
    expect(sql.replace(/--.*$/gm, '')).not.toMatch(/^\s*(begin|commit|rollback)\s*;/im);
    expect(sql.trimEnd()).toMatch(/insert into schema_migrations \(version, name\) values \('0007', 'drawing_role'\);$/);
  });
});

describe('after 0007', () => {
  it('adds no row and leaves the existing rows unchanged', async () => {
    expect(await settings()).toEqual(before);
  });
  it('the checks keep their names', async () => {
    expect(await checks()).toEqual(CHECKS);
  });
  it('accepts drawing as a role (key_source defaults to own) and as a key source', async () => {
    await db.query(`insert into ai_settings (role) values ('drawing')`);
    expect(await rows(`select key_source from ai_settings where role = 'drawing'`)).toEqual([{ key_source: 'own' }]);
    await db.query(`update ai_settings set key_source = 'drawing' where role = 'mentor'`);
    expect(await rows(`select key_source from ai_settings where role = 'mentor'`)).toEqual([{ key_source: 'drawing' }]);
  });
  it('still refuses other roles and key sources', async () => {
    await expect(db.query(`insert into ai_settings (role) values ('teacher')`)).rejects.toThrow(/check constraint/);
    await expect(db.query(`update ai_settings set key_source = 'teacher' where role = 'mentor'`)).rejects.toThrow(/check constraint/);
  });
});
