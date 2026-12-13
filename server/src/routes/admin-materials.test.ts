// #213: the server refuses a bad brief material before anything is saved, says which item and why, and keeps a good list as sent.
// The refused lists are the table the shared schema and the mock API are tested with (material-cases.ts).
import { readFileSync } from 'node:fs';
import { ScenarioInput } from '@remath/shared';
import { REFUSED_LISTS } from '@remath/shared/material-cases';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- stub rows mirror untyped PostgREST JSON
type Row = Record<string, any>;
const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const config = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '1' }, read);
const NOAH = ScenarioInput.parse(JSON.parse(read('db/seed/scenarios/noah.json')));
const AT = '2026-12-13T00:00:00.000Z', STORED = crypto.randomUUID();
const body = (ko: unknown, en: unknown = []) => ({ ...NOAH, translations: { ko: { ...NOAH.translations.ko, brief_materials: ko }, en: { ...NOAH.translations.en, brief_materials: en } } });

/** One stored scenario; save_scenario replaces or adds a row and records what it was given. */
async function setup() {
  const saves: Row[] = [], stored: Row[] = [];
  const write = (id: string, { translations, ...cols }: Row) => {
    stored.splice(0, stored.length, ...stored.filter(s => s.id !== id), { ...cols, id, slug: id, status: 'draft', compiled_prompt: null, created_at: AT, updated_at: AT,
      scenario_translations: ['ko', 'en'].map(lang => ({ lang, ...translations[lang] })), group_scenarios: [], sessions: [{ count: 0 }], test_sessions: [{ count: 0 }] });
  };
  write(STORED, body([]));
  const admin = { id: crypto.randomUUID(), nickname: 'admin', role: 'admin', pw_updated_at: AT, password_hash: 'x' };
  const tables: Record<string, () => Row[]> = {
    auth_sessions: () => [{ token_hash: sha256('adm'), realm: 'admin', expires_at: new Date(Date.now() + 3600_000).toISOString(), user: admin }],
    scenarios: () => stored, audit_log: () => [],
  };
  const from = (table: string) => {
    let rows = structuredClone(tables[table]()), one = false;
    const b = { select: () => b, insert: () => b, maybeSingle: () => { one = true; return b; },
      eq: (c: string, v: unknown) => { if (!c.includes('.')) rows = rows.filter(r => r[c] === v); return b; },
      then: (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => Promise.resolve({ data: one ? rows[0] ?? null : rows, error: null }).then(ok, ko) };
    return b;
  };
  const rpc = async (name: string, args: Row) => {
    if (name !== 'save_scenario') throw new Error(`unexpected rpc ${name}`);
    saves.push(args);
    write(args.p_id, structuredClone(args.p_input));
    return { data: true, error: null };
  };
  const app = await buildApp({ db: { from, rpc } as unknown as Db, config });
  const req = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object) => app.inject({ method, url: `/api/admin/scenarios${url}`, payload, cookies: { remath_admin: 'adm' } });
  return { saves, req };
}

describe('a save with a brief material that breaks a rule', () => {
  it.each(REFUSED_LISTS)('$name: POST and PUT answer 400 with the item and the reason, and nothing is saved', async ({ list, at, code }) => {
    const { saves, req } = await setup();
    for (const r of [await req('POST', '', body(list)), await req('PUT', `/${STORED}`, body(list))]) {
      expect([r.statusCode, r.json().error.code]).toEqual([400, 'validation_failed']);
      expect(r.json().error.details).toContainEqual(expect.objectContaining({ code, path: ['translations', 'ko', 'brief_materials', ...at] }));
    }
    expect(saves).toEqual([]);
  });
});

describe('a save with good brief materials', () => {
  const ko = [{ kind: 'image', section: 'problem', url: 'https://example.org/ko.png', text: ' 막대 둘 ' }, { kind: 'video', section: 'solution', url: 'https://vimeo.com/76979871', text: '' }];
  const en = [{ kind: 'video', section: 'situation', url: 'https://youtu.be/dQw4w9WgXcQ', text: 'Lesson' }];
  it('hands both lists to save_scenario as sent and returns them, on create, update and read', async () => {
    const { saves, req } = await setup(), lists = (t: Row) => [t.ko.brief_materials, t.en.brief_materials];
    const made = await req('POST', '', body(ko, en));
    expect(made.statusCode, made.body).toBe(201);
    const put = await req('PUT', `/${STORED}`, body(en, ko));
    expect(put.statusCode, put.body).toBe(200);
    expect(saves.map(s => lists(s.p_input.translations))).toEqual([[ko, en], [en, ko]]);
    expect([made, put].map(r => lists(r.json().translations))).toEqual([[ko, en], [en, ko]]);
    expect(lists((await req('GET', `/${STORED}`)).json().translations)).toEqual([en, ko]);
  });
  it('a body without the key saves two empty lists', async () => {
    const { saves, req } = await setup(), old = structuredClone(body([])) as Row;
    for (const t of Object.values(old.translations) as Row[]) delete t.brief_materials;
    expect((await req('PUT', `/${STORED}`, old)).statusCode).toBe(200);
    expect(saves.map(s => [s.p_input.translations.ko.brief_materials, s.p_input.translations.en.brief_materials])).toEqual([[[], []]]);
  });
});
