// #211 (box 6): opening, reloading or restarting a chat never asks a model for a picture. With real keys configured, no provider is built and
// ai_settings is not read by any route a chat screen opens with; the stored picture comes back as data.
import { readFileSync } from 'node:fs';
import { PracticeHome, ScenarioInput } from '@remath/shared';
import { SEED_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { expect, it, vi } from 'vitest';
import { buildApp } from '../app.ts';
import { sha256 } from '../auth.ts';
import { loadConfig } from '../config.ts';
import type { Db } from '../db.ts';

const ROOT = new URL('../../../', import.meta.url), read = (p: string) => readFileSync(new URL(p, ROOT), 'utf8');
const config = loadConfig({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'k', MOCK_LLM: '0', KEY_VAULT_SECRET: Buffer.alloc(32, 5).toString('base64') }, read);
const NOAH = ScenarioInput.parse(JSON.parse(read('db/seed/scenarios/noah.json')));
const AT = '2026-12-12T00:00:00.000Z', SC = crypto.randomUUID(), SE = crypto.randomUUID(), GR = crypto.randomUUID();
const en = NOAH.translations.en, spec = SEED_DRAWINGS.noah;
const materials = [{ kind: 'image', section: 'problem', url: 'https://example.org/a.png', text: 'Two bars' }];

const scenario = { id: SC, slug: 'noah', status: 'published', lang: 'en', student_prefix: NOAH.student_prefix, mentor_prefix: NOAH.mentor_prefix, grade: NOAH.grade, internal: NOAH.internal,
  classification: NOAH.classification, compiled_prompt: null, created_at: AT, updated_at: AT, group_scenarios: [], sessions: [{ count: 0 }], test_sessions: [{ count: 0 }],
  scenario_translations: [{ lang: 'ko', ...NOAH.translations.ko }, { lang: 'en', ...en, problem_drawing: { spec, source: { problem: en.problem } }, solution_drawing: { removed: true } }] };
/** A teacher_scenarios row: the view's columns, a picture as its spec and a removed one as null. */
const publicRow = { id: SC, slug: 'noah', status: 'published', created_at: AT, updated_at: AT, lang: 'en', student_prefix: NOAH.student_prefix, mentor_prefix: NOAH.mentor_prefix, grade: NOAH.grade, name: en.name, description: en.description, problem: en.problem,
  chars: en.chars, greet: en.greet, classification: NOAH.classification, elicit: en.elicit, situation: en.situation, student_solution: en.student_solution, problem_drawing: spec, solution_drawing: null, brief_materials: materials };
const session = { id: SE, user_id: crypto.randomUUID(), scenario_id: SC, lang: 'en', started_at: AT, ended_at: null, goal_reached: false, report: null, user: { nickname: 'kim' }, scenario: { scenario_translations: [{ lang: 'en', name: en.name }] },
  turns: [{ seq: 1, speaker: 'student', text: en.greet, leverage: null, object: null, trigger: null, drawing: null, created_at: AT }], progress: { mis: [0, 0, 0, 0] }, counts: {} };

function fakeDb(calls: string[]) {
  const later = new Date(Date.now() + 3600_000).toISOString();
  const user = (role: string) => ({ id: crypto.randomUUID(), nickname: role, role, pw_updated_at: AT, password_hash: 'x' });
  const rows: Record<string, unknown[]> = {
    auth_sessions: ['admin', 'teacher'].map(r => ({ token_hash: sha256(r), realm: r, expires_at: later, user: user(r) })),
    scenarios: [scenario], sessions: [session], groups: [{ id: GR, name: 'g', group_scenarios: [{ scenario_id: SC }] }], teacher_scenarios: [publicRow], start_session: [SE],
  };
  const query = (label: string, name: string) => {
    calls.push(label);
    let data = rows[name] as Record<string, unknown>[], one = name === 'start_session';
    const b: object = new Proxy({}, { get: (_, k) => {
      if (k === 'then') return (ok: (v: unknown) => unknown) => Promise.resolve({ data: one ? data[0] : data, error: null }).then(ok);
      if (k === 'maybeSingle') return () => { one = true; return b; };
      if (k === 'range') return (from: number) => { data = data.slice(from); return b; };
      return (c: string, v: unknown) => { if (k === 'eq' && c === 'token_hash') data = data.filter(r => r.token_hash === v); return b; };
    } });
    return b;
  };
  return { from: (t: string) => query(`from ${t}`, t), rpc: (f: string) => query(`rpc ${f}`, f) } as unknown as Db;
}

it('every route a chat opens with reads the stored picture and reaches neither ai_settings nor a provider', async () => {
  const calls: string[] = [], providersFor = vi.fn(() => { throw new Error('a provider was built'); });
  const app = await buildApp({ db: fakeDb(calls), config, providersFor });
  const open = async (realm: 'teacher' | 'admin', method: 'GET' | 'POST', url: string) => {
    const r = await app.inject({ method, url, cookies: { [`remath_${realm}`]: realm }, headers: { 'x-remath-realm': realm }, ...method === 'POST' && { payload: { scenario_id: SC } } });
    expect([url, r.statusCode], r.body).toEqual([url, method === 'POST' ? 201 : 200]);
    return r.json();
  };
  const practice = PracticeHome.parse(await open('teacher', 'GET', '/api/practice'));
  expect(practice.scenarios[0]).toMatchObject({ problem_drawing: spec, solution_drawing: null, brief_materials: materials });
  for (let i = 0; i < 2; i++) {   // the first session and a later one
    await open('teacher', 'POST', '/api/sessions');
    await open('teacher', 'GET', '/api/sessions/current');
    await open('teacher', 'GET', `/api/sessions/${SE}`);
    expect((await open('admin', 'GET', `/api/admin/scenarios/${SC}`)).translations.en.problem_drawing.spec).toEqual(spec);
    await open('admin', 'POST', '/api/sessions');
    await open('admin', 'GET', `/api/admin/sessions/${SE}`);
  }
  expect(providersFor).not.toHaveBeenCalled();
  expect(calls.filter(c => /ai_settings|fill_brief_drawing|save_scenario/.test(c))).toEqual([]);
});
