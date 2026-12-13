// A-4 (part): the five samples load published with compiled prompts, getScenarioPrompt = compileScenario. A-10 (part): getProviders.
// HTTP groups run on any target (seam.ts); [mock] groups read the stored compiled prompt, inject templates (c7) or read audit rows (A-8).
import * as S from '@remath/shared';
import { compileScenario, TEMPLATES } from '@remath/prompts';
import { MOCK_BRIEF_DRAWINGS } from '@remath/shared/drawing-fixtures';
import { REFUSED_LISTS } from '@remath/shared/material-cases';
import { mockProvider, type Provider } from '@remath/shared/engine';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { ApiError } from '../types.ts';
import { memoryStorage, seedDb, Store, STORAGE_KEY } from './store.ts';
import { ADMIN_PW, describeMock, mockTarget, T0, target, type Target } from '../seam.ts';

async function admin(t: Target = target()) {
  const api = t.api('admin');
  await api.adminLogin({ nickname: 'admin', password: ADMIN_PW });
  return api;
}

describe('sample scenarios (H-38, G-33)', () => {
  it('list cards: names, language, misconception and classification counts, no groups', async () => {
    const list = await (await admin()).listScenarios();
    for (const s of list) expect(S.ScenarioSummary.strict().parse(s)).toEqual(s);
    expect(list.map(s => [s.name, s.lang, s.misconception_count, s.classification_count.leverage, s.classification_count.object, s.groups.length, s.session_count]))
      .toEqual([['가브리엘', 'ko', 3, 4, 9, 0, 0], ['Noah', 'en', 4, 4, 9, 0, 0], ['지우', 'ko', 3, 4, 9, 0, 0], ['하준', 'ko', 3, 0, 0, 0, 0], ['서연', 'ko', 3, 4, 9, 0, 0]]);
  });
  it('getScenario returns the stored ScenarioInput with both editions', async () => {
    const api = await admin(), id = (await api.listScenarios()).find(s => s.slug === 'seoyeon')!.id;
    const s = await api.getScenario(id);
    expect(S.ScenarioAdmin.parse(s)).toBeTruthy();
    expect(S.ScenarioInput.parse(s)).toEqual(S.ScenarioInput.parse(seoyeon));
    expect(s).not.toHaveProperty('compiled_prompt');
  });
  it('getScenarioPrompt = compileScenario of the active language edition', async () => {
    const api = await admin(), list = await api.listScenarios();
    for (const { id } of list) {
      const s = await api.getScenario(id);
      expect(await api.getScenarioPrompt(id)).toEqual(compileScenario(s, s.translations[s.lang], s.lang, TEMPLATES));
    }
    const hajun = list.find(s => s.slug === 'hajun')!;
    expect((await api.getScenarioPrompt(hajun.id)).analysis).toBeNull();
  });
  it('unknown id → 404; teacher realm → 401', async () => {
    const api = await admin();
    await expect(api.getScenarioPrompt('00000000-0000-4000-8000-0000000000ff')).rejects.toSatisfy(e => e instanceof ApiError && e.status === 404);
    const teacher = target().api('teacher');
    await expect(teacher.getProviders()).rejects.toSatisfy(e => e instanceof ApiError && e.status === 401);
  });
});

describe('providers (A-10 part, D-20)', () => {
  it('getProviders passes ProvidersFile with the 2026-12 contents (#115)', async () => {
    const p = S.ProvidersFile.parse(await (await admin()).getProviders());
    expect([p.openai.models.length, p.anthropic.models.length, p.gemini.models.length]).toEqual([10, 5, 6]);
    // exactly one recommended model per provider, first in its list
    for (const [k, id] of [['openai', 'gpt-6.2-astra'], ['anthropic', 'claude-fable-5-2'], ['gemini', 'gemini-4-carbon']] as const) {
      expect(p[k].models.filter(m => m.recommended).map(m => m.id)).toEqual([id]);
      expect(p[k].models[0].id).toBe(id);
    }
    const model = (k: 'openai' | 'anthropic' | 'gemini', id: string) => p[k].models.find(m => m.id === id);
    expect(model('openai', 'gpt-6.2-astra')).toEqual({ id: 'gpt-6.2-astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], recommended: true });   // no documented model default
    expect(model('openai', 'gpt-6.2-sol')).toEqual({ id: 'gpt-6.2-sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'] });
    expect(model('openai', 'gpt-6.1-terra')).toEqual({ id: 'gpt-6.1-terra', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' });
    expect(model('anthropic', 'claude-fable-5-2')).toEqual({ id: 'claude-fable-5-2', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high', recommended: true });
    expect(model('anthropic', 'claude-fable-5-1')).toEqual({ id: 'claude-fable-5-1', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high' });
    expect(model('gemini', 'gemini-4-carbon')).toEqual({ id: 'gemini-4-carbon', efforts: ['low', 'medium', 'high'], default_effort: 'medium', recommended: true });
    for (const id of ['gemini-4-neon', 'gemini-4-hydrogen']) expect(model('gemini', id)).toEqual({ id, efforts: ['low', 'medium', 'high', 'xhigh'], default_effort: 'high' });
    expect(p.gemini.efforts).toEqual(['minimal', 'low', 'medium', 'high', 'xhigh']);
    expect(p.gemini.models.map(m => m.id)).not.toContain('gemini-4-argon');   // deprecated: reroutes to gemini-4-carbon from 2026-12-15
    expect(p.gemini.models.map(m => m.id)).not.toContain('gemini-3.8-pro');
    expect(p.openai.models.flatMap(m => m.efforts)).not.toContain('minimal');
    expect(p.openai.models.find(m => m.id === 'gpt-5.5')!.efforts).not.toContain('max');
  });
});

// ---- A-4 admin scenarios (#26): create/update → draft, review c1–c9, publish 422 ×2 / compiled, delete 409; A-8 scenario.* rows.
const SAMPLE = S.ScenarioInput.parse(seoyeon), EMPTY = { problem_drawing: null, solution_drawing: null };
type Input = typeof SAMPLE;
/** The sample without its own pictures (#214): every slot is empty. */
const SEO: Input = { ...SAMPLE, translations: { ko: { ...SAMPLE.translations.ko, ...EMPTY }, en: { ...SAMPLE.translations.en, ...EMPTY } } };
const PW = 'abcd1234';
async function env(t: Target = target()) {
  const a = t.api('admin'), teacher = t.api('teacher');
  await a.adminLogin({ nickname: 'admin', password: ADMIN_PW });
  return { admin: a, teacher, adminId: (await a.adminMe()).id };
}
async function rejects(p: Promise<unknown>, status: number, code: string): Promise<ApiError> {
  try { await p; } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    expect([(e as ApiError).status, (e as ApiError).code]).toEqual([status, code]);
    return e as ApiError;
  }
  throw new Error(`expected ${status} ${code}`);
}
const ALL = ['m1', 'm2', 'm3', 'm4'] as const;
const ko = (patch: Partial<Input['translations']['ko']>): Input => ({ ...SEO, translations: { ...SEO.translations, ko: { ...SEO.translations.ko, ...patch } } });
const statuses = (r: z.infer<typeof S.ReviewResult>) => Object.fromEntries(r.auto.map(c => [c.id, c.status]));

describe('A-4 create and update', () => {
  it('createScenario → draft with a server slug and no compiled prompt; getScenario returns both editions', async () => {
    const { admin } = await env();
    const s = await admin.createScenario(SEO);
    expect(S.ScenarioSaved.strict().parse(s)).toMatchObject({ status: 'draft', groups: [], session_count: 0, created_at: expect.any(String) });
    expect(s.slug).toMatch(/^[a-z0-9-]+$/);
    expect((await admin.listScenarios()).map(x => x.slug)).not.toContain(undefined);
    expect(new Set((await admin.listScenarios()).map(x => x.slug)).size).toBe(6);
    const { ko, en } = SEO.translations, pictures = { problem_drawing: expect.objectContaining({ spec: expect.any(Object) }), solution_drawing: expect.objectContaining({ spec: expect.any(Object) }) };
    expect(S.ScenarioInput.parse(await admin.getScenario(s.id))).toEqual({ ...SEO, translations: { ko: { ...ko, ...pictures }, en: { ...en, ...pictures } } });   // drawn at save (#211)
    expect(await admin.getScenarioPrompt(s.id)).toEqual(compileScenario(SEO, SEO.translations.ko, 'ko', TEMPLATES));
  });
  it('misconception counts must align across both editions and internal → 400', async () => {
    const { admin } = await env();
    await rejects(admin.createScenario(ko({ misconceptions: SEO.translations.ko.misconceptions.slice(1) })), 400, 'validation_failed');
    expect(await admin.listScenarios()).toHaveLength(5);
  });
  it('PUT on a published scenario → draft, compiled prompt dropped; the teacher can no longer start it (403) but the admin can', async () => {
    const { admin, teacher } = await env();
    const id = (await admin.listScenarios()).find(s => s.slug === 'seoyeon')!.id;
    const me = await teacher.signup({ nickname: 'Haneul', password: PW });
    await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [id] });
    const s = await admin.updateScenario(id, ko({ name: '서연이' }));
    expect([s.status, s.slug, s.translations.ko.name]).toEqual(['draft', 'seoyeon', '서연이']);
    expect((await teacher.getPractice()).scenarios).toEqual([]);
    await rejects(teacher.startSession({ scenario_id: id }), 403, 'forbidden');
    expect((await admin.startSession({ scenario_id: id })).turns[0].text).toBe(SEO.translations.ko.greet);
    await rejects(admin.updateScenario(crypto.randomUUID(), SEO), 404, 'not_found');
  });
});

describeMock('a save fills the empty brief drawing slots, like the server (#211)', () => {
  type Saved = z.infer<typeof S.ScenarioSaved>;
  const outcomes = (s: Saved) => Object.fromEntries(s.brief_drawings.map(b => [`${b.lang} ${b.kind}`, b.outcome]));
  const drawn = (kind: 'problem' | 'solution', { problem, student_solution }: Input['translations']['ko']) =>
    ({ spec: MOCK_BRIEF_DRAWINGS[kind].first, source: kind === 'problem' ? { problem } : { problem, student_solution } });
  /** The mock provider, recording the drawing calls as 'kind'; the ones `fails` picks are thrown. */
  const recorder = (fails: (content: string) => boolean = () => false) => {
    const calls: string[] = [];
    const provider: Provider = { ...mockProvider, complete: req => {
      calls.push((req.context as { brief: { kind: string } }).brief.kind);
      if (fails(req.messages[0].content)) throw new Error('x');
      return mockProvider.complete(req);
    } };
    return { calls, provider };
  };
  it('boxes 2, 3: create and update fill all four slots with the text they were made from; the stored scenario and the public view carry them', async () => {
    const t = mockTarget(), { admin, teacher } = await env(t), s = await admin.createScenario(SEO);
    expect(S.ScenarioSaved.strict().parse(s)).toEqual(s);
    expect(outcomes(s)).toEqual({ 'ko problem': 'generated', 'ko solution': 'generated', 'en problem': 'generated', 'en solution': 'generated' });
    const { brief_drawings: _, ...stored } = s;
    expect(await admin.getScenario(s.id)).toEqual(stored);
    for (const lang of ['ko', 'en'] as const) for (const kind of ['problem', 'solution'] as const) expect(s.translations[lang][`${kind}_drawing`]).toEqual(drawn(kind, SEO.translations[lang]));
    expect(outcomes(await admin.updateScenario(s.id, S.ScenarioInput.parse(s)))).toEqual({});
    await admin.publishScenario(s.id, { confirmed: [...ALL] });
    const me = await teacher.signup({ nickname: 'Haneul', password: PW });
    await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [s.id] });
    expect((await teacher.getPractice()).scenarios[0]).toMatchObject({ problem_drawing: MOCK_BRIEF_DRAWINGS.problem.first, solution_drawing: MOCK_BRIEF_DRAWINGS.solution.first });
  });
  it('box 3: a failing drawing call fails only its slot; the text is saved and a published scenario can still be published', async () => {
    const p = recorder(c => c.startsWith(`[PROBLEM]\n| ${SEO.translations.ko.problem.split('\n')[0]}`) && !c.includes('[SOLUTION]'));
    const { admin } = await env(mockTarget({ provider: p.provider })), s = await admin.createScenario(SEO);
    expect(outcomes(s)).toEqual({ 'ko problem': 'failed', 'ko solution': 'generated', 'en problem': 'generated', 'en solution': 'generated' });
    expect([s.translations.ko.problem, s.translations.ko.problem_drawing]).toEqual([SEO.translations.ko.problem, null]);
    expect((await admin.publishScenario(s.id, { confirmed: [...ALL] })).status).toBe('published');
  });
  it('boxes 4, 8: a removed slot and a picture made from older text stay as sent, without a call; blank text asks for nothing; text over the cap is saved', async () => {
    const p = recorder(), { admin } = await env(mockTarget({ provider: p.provider }));
    const stale = { spec: MOCK_BRIEF_DRAWINGS.problem.revised, source: { problem: 'an older text' } };
    const a = await admin.createScenario({ ...SEO, translations: { ko: { ...SEO.translations.ko, problem_drawing: stale, solution_drawing: { removed: true } }, en: { ...SEO.translations.en, problem: 'x'.repeat(2001), student_solution: '' } } });
    expect(outcomes(a)).toEqual({ 'en problem': 'too_long' });
    expect([a.translations.ko.problem_drawing, a.translations.ko.solution_drawing, a.translations.en.problem.length, p.calls]).toEqual([stale, { removed: true }, 2001, []]);
  });
  it('only the slots whose key was in the body are filled and reported (F5): an older editor sends none and publishes without new pictures', async () => {
    const without = (...missing: string[]) => {
      const body = structuredClone(SEO) as unknown as { translations: Record<string, Record<string, unknown>> };
      for (const at of missing) { const [lang, kind] = at.split(' '); delete body.translations[lang][`${kind}_drawing`]; }
      return body as unknown as Input;
    };
    const p = recorder(), { admin } = await env(mockTarget({ provider: p.provider })), none = without('ko problem', 'ko solution', 'en problem', 'en solution');
    const pictures = ({ translations: { ko, en } }: Pick<Input, 'translations'>) => [ko.problem_drawing, ko.solution_drawing, en.problem_drawing, en.solution_drawing];
    const a = await admin.createScenario(none);
    expect([outcomes(a), pictures(a), p.calls]).toEqual([{}, [null, null, null, null], []]);
    expect(outcomes(await admin.updateScenario(a.id, without('ko solution', 'en problem')))).toEqual({ 'ko problem': 'generated', 'en solution': 'generated' });
    expect(p.calls.sort()).toEqual(['problem', 'solution']);
    const b = await admin.updateScenario(a.id, none), published = await admin.publishScenario(a.id, { confirmed: [...ALL] });
    expect([outcomes(b), published.status, pictures(published), p.calls.length]).toEqual([{}, 'published', [null, null, null, null], 2]);
  });
  it('a sample saved as it is keeps the pictures it came with (#214): no call, nothing reported', async () => {
    const p = recorder(), { admin } = await env(mockTarget({ provider: p.provider })), s = await admin.createScenario(SAMPLE);
    expect([outcomes(s), p.calls, s.translations]).toEqual([{}, [], SAMPLE.translations]);
  });
  it('a save that overtakes a slower one keeps its own text and pictures', async () => {
    let open!: () => void, held = 0;
    const opened = new Promise<void>(r => { open = r; });
    const provider: Provider = { ...mockProvider, async *complete(req) { if (held++ < 4) await opened; yield* mockProvider.complete(req); } };
    const { admin } = await env(mockTarget({ provider })), id = (await admin.listScenarios()).find(s => s.slug === 'seoyeon')!.id;
    const slow = admin.updateScenario(id, SEO), fast = await admin.updateScenario(id, ko({ problem: '새 문제' }));
    open();
    const { brief_drawings: _, ...now } = fast;
    expect((await slow).translations).toEqual(now.translations);
    expect(now.translations.ko.problem_drawing).toEqual(drawn('problem', { ...SEO.translations.ko, problem: '새 문제' }));
  });
});

describe('A-4 review c1–c9 on the active edition', () => {
  it('Seoyeon passes all nine; no classification → c6 INFO and still publishable', async () => {
    const { admin } = await env();
    const r = await admin.reviewScenario((await admin.createScenario(SEO)).id);
    expect(S.ReviewResult.strict().parse(r)).toEqual({ auto: ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9'].map(id => ({ id, status: 'pass' })), publishable: true });
    const none = await admin.reviewScenario((await admin.createScenario({ ...SEO, classification: { leverage: [], object: [] } })).id);
    expect([statuses(none).c6, none.publishable]).toEqual(['info', true]);
  });
  const breakers: [string, Input][] = [
    ['c1', { ...SEO, internal: { ...SEO.internal, baseline: '' } }],
    ['c2', ko({ misconceptions: SEO.translations.ko.misconceptions.map((m, i) => i === 2 ? { ...m, kw: '' } : m) })],
    ['c3', ko({ t3: '' })],
    ['c4', ko({ confused: [] })],
    ['c5', ko({ misconceptions: SEO.translations.ko.misconceptions.map((m, i) => i ? m : { ...m, c: '최소공배수로 바꾸면 돼요.' }) })],
    ['c6', { ...SEO, classification: { ...SEO.classification, leverage: SEO.classification.leverage.map((r, i) => i ? r : { ...r, desc: '' }) } }],
  ];
  for (const [id, input] of breakers) {
    it(`${id} FAIL input → only ${id} fails, not publishable`, async () => {
      const { admin } = await env();
      const r = await admin.reviewScenario((await admin.createScenario(input)).id);
      expect(Object.entries(statuses(r)).filter(([, v]) => v === 'fail').map(([k]) => k)).toEqual([id]);
      expect(r.publishable).toBe(false);
    });
  }
  it('judges the active edition: an empty English t1 fails c3 only once lang is en', async () => {
    const { admin } = await env();
    const enBroken = { ...SEO, translations: { ...SEO.translations, en: { ...SEO.translations.en, t1: '' } } };
    expect(statuses(await admin.reviewScenario((await admin.createScenario(enBroken)).id)).c3).toBe('pass');
    expect(statuses(await admin.reviewScenario((await admin.createScenario({ ...enBroken, lang: 'en' })).id)).c3).toBe('fail');
    await rejects(admin.reviewScenario(crypto.randomUUID()), 404, 'not_found');
  });
});

describe('A-4 publish', () => {
  it('422 review_failed with the ReviewResult in details: when a check fails, and when fewer than four confirmations', async () => {
    const { admin } = await env();
    const bad = await admin.createScenario(ko({ t2: '' }));
    const e1 = await rejects(admin.publishScenario(bad.id, { confirmed: [...ALL] }), 422, 'review_failed');
    expect(S.ReviewResult.parse(e1.body.error.details)).toMatchObject({ publishable: false });
    const good = await admin.createScenario(SEO);
    const e2 = await rejects(admin.publishScenario(good.id, { confirmed: ['m1', 'm2', 'm3', 'm3'] }), 422, 'review_failed');
    expect(S.ReviewResult.parse(e2.body.error.details)).toMatchObject({ publishable: true });
    expect((await admin.getScenario(good.id)).status).toBe('draft');
    await rejects(admin.publishScenario(crypto.randomUUID(), { confirmed: [...ALL] }), 404, 'not_found');
  });
  it('a correction keyword with an empty alternative (조각|) fails review c2 and publish is refused review_failed (#159)', async () => {
    const { admin } = await env();
    const s = await admin.createScenario(ko({ misconceptions: SEO.translations.ko.misconceptions.map((m, i) => i ? m : { ...m, kw: '조각|' }) }));
    const r = await admin.reviewScenario(s.id);
    expect([Object.entries(statuses(r)).filter(([, v]) => v === 'fail').map(([k]) => k), r.publishable]).toEqual([['c2'], false]);
    const e = await rejects(admin.publishScenario(s.id, { confirmed: [...ALL] }), 422, 'review_failed');
    expect(S.ReviewResult.parse(e.body.error.details)).toEqual(r);
    expect((await admin.getScenario(s.id)).status).toBe('draft');
  });
  it('success → published, getScenarioPrompt = compileScenario of the active edition', async () => {
    const { admin } = await env();
    const en = { ...SEO, lang: 'en' as const };
    const s = await admin.publishScenario((await admin.createScenario(en)).id, { confirmed: [...ALL] });
    expect(S.ScenarioAdmin.strict().parse(s).status).toBe('published');
    const expected = compileScenario(SEO, SEO.translations.en, 'en', TEMPLATES);
    expect(await admin.getScenarioPrompt(s.id)).toEqual(expected);
    expect(expected.student).toContain(SEO.translations.en.name);
  });
});

// #181: an admin test chat is the admin's own practice session. session_count counts every session; teacher_session_count only
// the teachers' (예비교사), the ones that block a delete.
/** Four published scenarios; teacher Haneul's group has `mixed` and `teacherOnly`. Each session is started and ended. */
async function counted() {
  const { admin, teacher } = await env();
  const make = async () => (await admin.publishScenario((await admin.createScenario(SEO)).id, { confirmed: [...ALL] })).id;
  const ids = { mixed: await make(), adminOnly: await make(), teacherOnly: await make(), empty: await make() };
  const me = await teacher.signup({ nickname: 'Haneul', password: PW });
  await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [ids.mixed, ids.teacherOnly] });
  for (const id of [ids.mixed, ids.adminOnly]) await admin.endSession((await admin.startSession({ scenario_id: id })).session.id);
  for (const id of [ids.mixed, ids.teacherOnly]) await teacher.endSession((await teacher.startSession({ scenario_id: id })).session.id);
  return { admin, teacher, ids };
}

describe('#181 teacher_session_count', () => {
  it('list and detail: one teacher + one admin session 2/1, admin-only 1/0, teacher-only 1/1, none 0/0', async () => {
    const { admin, ids } = await counted();
    const want = [[ids.mixed, 2, 1], [ids.adminOnly, 1, 0], [ids.teacherOnly, 1, 1], [ids.empty, 0, 0]] as const;
    const list = await admin.listScenarios();
    for (const s of list) expect(S.ScenarioSummary.strict().parse(s)).toEqual(s);
    for (const [id, session_count, teacher_session_count] of want) {
      expect(list.find(s => s.id === id), `list ${id}`).toMatchObject({ session_count, teacher_session_count });
      expect(await admin.getScenario(id), `detail ${id}`).toMatchObject({ session_count, teacher_session_count });
    }
  });
});

describe('A-4 delete', () => {
  it('409 scenario_has_sessions with both counts when a teacher has a record; without records it is removed, also from groups', async () => {
    const { admin, ids } = await counted();
    const e = await rejects(admin.deleteScenario(ids.mixed), 409, 'scenario_has_sessions');
    expect(e.body.error.details).toEqual({ session_count: 2, teacher_session_count: 1 });
    expect((await admin.listScenarios()).map(s => s.id)).toContain(ids.mixed);
    const fresh = await admin.createScenario(SEO);
    const g = await admin.createGroup({ name: 'A', member_ids: [], scenario_ids: [fresh.id] });
    await admin.deleteScenario(fresh.id);
    await rejects(admin.getScenario(fresh.id), 404, 'not_found');
    expect((await admin.listGroups()).find(x => x.id === g.id)!.scenarios).toEqual([]);
    await rejects(admin.deleteScenario(fresh.id), 404, 'not_found');
  });
});

// #181: admin test chats (the admin's own practice sessions) no longer block a delete; they go with the scenario.
describe('#181 delete a scenario that only has admin test chats', () => {
  it('a draft with one unfinished test chat is deleted; the session leaves the history list and the admin can start a test chat elsewhere', async () => {
    const { admin } = await env();
    const draft = await admin.createScenario(SEO);
    const sid = (await admin.startSession({ scenario_id: draft.id })).session.id;
    expect((await admin.listScenarios()).find(s => s.id === draft.id)).toMatchObject({ session_count: 1, teacher_session_count: 0 });
    expect((await admin.listAdminSessions({})).map(x => x.id)).toContain(sid);
    await admin.deleteScenario(draft.id);
    await rejects(admin.getScenario(draft.id), 404, 'not_found');
    expect((await admin.listScenarios()).map(s => s.id)).not.toContain(draft.id);
    expect((await admin.listAdminSessions({})).map(x => x.id)).not.toContain(sid);
    const other = (await admin.listScenarios()).find(s => s.slug === 'seoyeon')!.id;
    expect((await admin.startSession({ scenario_id: other })).session.scenario_id).toBe(other);
  });
  it('ended and unfinished test chats on one scenario both go', async () => {
    const { admin } = await env();
    const draft = await admin.createScenario(SEO);
    await admin.endSession((await admin.startSession({ scenario_id: draft.id })).session.id);
    await admin.startSession({ scenario_id: draft.id });
    await admin.deleteScenario(draft.id);
    expect((await admin.listAdminSessions({})).filter(x => x.scenario_id === draft.id)).toEqual([]);
  });
  it('a teacher record → 409 with both counts; the admin test chat and the teacher record both stay', async () => {
    const { admin, ids } = await counted();
    const before = (await admin.listAdminSessions({})).filter(x => x.scenario_id === ids.mixed);
    expect(before).toHaveLength(2);
    const e = await rejects(admin.deleteScenario(ids.mixed), 409, 'scenario_has_sessions');
    expect(e.body.error.details).toEqual({ session_count: 2, teacher_session_count: 1 });
    expect((await admin.listAdminSessions({})).filter(x => x.scenario_id === ids.mixed)).toEqual(before);
    expect(await admin.getScenario(ids.mixed)).toMatchObject({ session_count: 2, teacher_session_count: 1 });
    await rejects(admin.deleteScenario(ids.teacherOnly), 409, 'scenario_has_sessions');
    await admin.deleteScenario(ids.adminOnly);
    await rejects(admin.getScenario(ids.adminOnly), 404, 'not_found');
  });
});

describe('#110 public texts situation / student_solution', () => {
  const both = (ko: [string, string], en: [string, string], base: Input = SEO): Input => ({ ...base, translations: {
    ko: { ...base.translations.ko, situation: ko[0], student_solution: ko[1] }, en: { ...base.translations.en, situation: en[0], student_solution: en[1] } } });
  async function published(input: Input) {
    const { admin, teacher } = await env();
    const s = await admin.publishScenario((await admin.createScenario(input)).id, { confirmed: [...ALL] });
    const me = await teacher.signup({ nickname: 'Haneul', password: PW });
    await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [s.id] });
    return { admin, id: s.id, row: (await teacher.getPractice()).scenarios.find(x => x.id === s.id)! };
  }
  it('both editions are saved and read back; the teacher row carries the active edition', async () => {
    const input = both(['수업 상황', '풀이\n답: 0.65'], ['Situation', 'Steps\nAnswer: 0.65']);
    const { admin, id, row } = await published(input);
    const got = await admin.getScenario(id);
    expect([got.translations.ko, got.translations.en].map(t => [t.situation, t.student_solution])).toEqual([['수업 상황', '풀이\n답: 0.65'], ['Situation', 'Steps\nAnswer: 0.65']]);
    expect(row).toMatchObject({ lang: 'ko', situation: '수업 상황', student_solution: '풀이\n답: 0.65' });
  });
  it('a scenario saved and published with only baseline written has student_solution \'\' for the teacher (no silent fill)', async () => {
    const input = both(['', ''], ['', '']);
    expect(input.internal.baseline).not.toBe('');
    const { row } = await published(input);
    expect(row).toMatchObject({ situation: '', student_solution: '' });
  });
  it('a blank solution with a Taking Over category → c8 INFO, publish succeeds and the solution stays \'\' (#202)', async () => {
    const { admin } = await env();
    const { id } = await admin.createScenario(ko({ student_solution: '' }));
    const r = await admin.reviewScenario(id);
    expect(r.auto.filter(c => c.status !== 'pass')).toEqual([{ id: 'c8', status: 'info' }]);
    expect(r.publishable).toBe(true);
    expect((await admin.publishScenario(id, { confirmed: [...ALL] })).status).toBe('published');
    expect((await admin.getScenario(id)).translations.ko.student_solution).toBe('');
  });
});

describeMock('#110 stored mock DB', () => {
  it('a store saved before the two public texts loads them as \'\' on both editions', async () => {
    const storage = memoryStorage(), old = seedDb(T0);
    for (const s of old.scenarios) for (const t of [s.translations.ko, s.translations.en]) {
      delete (t as Partial<typeof t>).situation; delete (t as Partial<typeof t>).student_solution;
    }
    storage.setItem(STORAGE_KEY, JSON.stringify(old));
    const { admin } = await env(mockTarget({ store: new Store(storage, () => seedDb(T0)) }));
    for (const { id } of await admin.listScenarios()) {
      const s = await admin.getScenario(id);
      expect(S.ScenarioAdmin.strict().parse(s)).toEqual(s);
      expect([s.translations.ko, s.translations.en].map(t => [t.situation, t.student_solution])).toEqual([['', ''], ['', '']]);
    }
  });
});

// #211 (ADR-0007): one slot per picture and edition, null | {spec, source} | {removed: true}.
const SPEC: S.DrawingSpec = { v: 1, w: 200, h: 100, shapes: [{ kind: 'text', x: 10, y: 20, text: 'stored' }] };
const REMOVED = { removed: true as const };
/** A drawn slot pair for an edition's current texts. */
const drawnSlots = (t: { problem: string; student_solution: string }) => ({ problem_drawing: { spec: SPEC, source: { problem: t.problem } },
  solution_drawing: { spec: SPEC, source: { problem: t.problem, student_solution: t.student_solution } } });
const slotsOf = (s: Pick<Input, 'translations'>) => Object.fromEntries((['ko', 'en'] as const).map(l => [l, [s.translations[l].problem_drawing, s.translations[l].solution_drawing]]));

describe('#211 brief drawing slots in storage', () => {
  it('a drawn and a removed slot come back unchanged per edition; the teacher row has only the spec of the active edition', async () => {
    const { admin, teacher } = await env();
    const input: Input = { ...SEO, translations: { ko: { ...SEO.translations.ko, ...drawnSlots(SEO.translations.ko), solution_drawing: REMOVED }, en: { ...SEO.translations.en, ...drawnSlots(SEO.translations.en) } } };
    const { id } = await admin.createScenario(input);
    expect(slotsOf(await admin.getScenario(id))).toEqual(slotsOf(input));
    await admin.publishScenario(id, { confirmed: [...ALL] });
    const me = await teacher.signup({ nickname: 'Haneul', password: PW });
    await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [id] });
    expect((await teacher.getPractice()).scenarios.find(x => x.id === id)).toMatchObject({ lang: 'ko', problem_drawing: SPEC, solution_drawing: null });
  });
});

describeMock('#211 stored mock DB', () => {
  it('a store saved before the brief drawings loads every slot as null', async () => {
    const storage = memoryStorage(), old = seedDb(T0);
    for (const s of old.scenarios) for (const t of [s.translations.ko, s.translations.en]) {
      delete (t as Partial<typeof t>).problem_drawing; delete (t as Partial<typeof t>).solution_drawing;
    }
    storage.setItem(STORAGE_KEY, JSON.stringify(old));
    const { admin } = await env(mockTarget({ store: new Store(storage, () => seedDb(T0)) }));
    for (const { id } of await admin.listScenarios()) {
      const s = await admin.getScenario(id);
      expect(S.ScenarioAdmin.strict().parse(s)).toEqual(s);
      expect(slotsOf(s)).toEqual({ ko: [null, null], en: [null, null] });
    }
  });
});

// #213 (ADR-0008): one list of brief materials per edition, refused by the same table as the server (server/src/routes/admin-materials.test.ts).
describe('#213 brief materials in storage', () => {
  const KO: S.BriefMaterial[] = [{ kind: 'image', section: 'problem', url: 'https://example.org/ko.png', text: ' 막대 둘 ' }, { kind: 'video', section: 'solution', url: 'https://vimeo.com/76979871', text: '' }];
  const EN: S.BriefMaterial[] = [{ kind: 'video', section: 'situation', url: 'https://youtu.be/dQw4w9WgXcQ', text: 'Lesson' }];
  const body = (ko: unknown, en: unknown = []) => ({ ...SEO, translations: { ko: { ...SEO.translations.ko, brief_materials: ko }, en: { ...SEO.translations.en, brief_materials: en } } }) as Input;
  it.each(REFUSED_LISTS)('$name: create and update are refused with the item and the reason, and nothing is saved', async ({ list, at, code }) => {
    const { admin } = await env(), id = (await admin.listScenarios()).find(s => s.slug === 'seoyeon')!.id, before = await admin.getScenario(id);
    for (const save of [() => admin.createScenario(body(list)), () => admin.updateScenario(id, body(list))]) {
      const details = (await rejects(save(), 400, 'validation_failed')).body.error.details as { code: string; path: PropertyKey[] }[];
      expect(details.map(d => ({ code: d.code, path: d.path.map(String) }))).toContainEqual({ code, path: ['translations', 'ko', 'brief_materials', ...at] });
    }
    expect([(await admin.listScenarios()).length, await admin.getScenario(id)]).toEqual([5, before]);
  });
  it('both lists come back as sent per edition; the teacher row has the list of the active edition', async () => {
    const { admin, teacher } = await env(), { id } = await admin.createScenario(body(KO, EN));
    const { ko, en } = (await admin.getScenario(id)).translations;
    expect([ko.brief_materials, en.brief_materials]).toEqual([KO, EN]);
    await admin.publishScenario(id, { confirmed: [...ALL] });
    const me = await teacher.signup({ nickname: 'Haneul', password: PW });
    await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [id] });
    expect((await teacher.getPractice()).scenarios.find(x => x.id === id)).toMatchObject({ lang: 'ko', brief_materials: KO });
  });
});

describeMock('#215 the files a save or a deletion gives up, like the server', () => {
  type List = S.BriefMaterial[];
  const pic = (file: string): S.BriefMaterial => ({ kind: 'image_file', section: 'problem', file, text: 'Two bars' });
  const lists = (ko?: List, en?: List): Input => { const b = structuredClone(SEO); for (const [t, list] of [[b.translations.ko, ko], [b.translations.en, en]] as const) { if (list) t.brief_materials = list; else delete (t as Partial<typeof t>).brief_materials; } return b; };
  async function files(n: number) {
    const t = mockTarget(), { admin } = await env(t), ids: string[] = [];
    for (let i = 0; i < n; i++) ids.push((await admin.uploadAttachment(new Blob(['GIF89a......']))).id);
    return { admin, ids, left: () => ids.filter(id => t.store.storage.getItem(`remath.mock.file.${id}`) !== null),
      dropped: () => t.store.db.audit_log.filter(a => a.action === 'attachment.delete').map(a => [a.target, a.meta]) };
  }
  it('a replaced file is gone after the save, with its audit row; the upload alone and a refused save remove nothing', async () => {
    const { admin, ids: [f1, f2], left, dropped } = await files(2), { id } = await admin.createScenario(lists([pic(f1)], []));
    await rejects(admin.updateScenario(id, lists([{ ...pic(f2), text: '' }], [])), 400, 'validation_failed');
    expect(left()).toEqual([f1, f2]);
    await admin.updateScenario(id, lists([pic(f2)], []));
    expect([left(), dropped()]).toEqual([[f2], [[f1, { scenario_id: id, cause: 'scenario.update' }]]]);
  });
  it('a file that the other edition or another scenario names stays, and so do the files of an edition whose list was not sent', async () => {
    const { admin, ids: [f1, f2, f3], left, dropped } = await files(3), { id } = await admin.createScenario(lists([pic(f1), pic(f2)], [pic(f1), pic(f3)]));
    await admin.createScenario(lists([], [pic(f2)]));
    await admin.updateScenario(id, lists([], [pic(f1), pic(f3)]));
    await admin.updateScenario(id, lists([], undefined));
    expect([left(), dropped()]).toEqual([[f1, f2, f3], []]);
  });
  it('deleting a scenario removes its files except one that another scenario names', async () => {
    const { admin, ids: [f1, f2], left, dropped } = await files(2), { id } = await admin.createScenario(lists([pic(f1)], [pic(f2)]));
    await admin.createScenario(lists([pic(f2)], []));
    await admin.deleteScenario(id);
    expect([left(), dropped()]).toEqual([[f2], [[f1, { scenario_id: id, cause: 'scenario.delete' }]]]);
  });
  it.each(['the record of the deleted file cannot be saved', 'the file cannot be removed'])('a save and a deletion stand when %s, and memory and Storage hold the same', async why => {
    const inner = memoryStorage(), full = () => { throw new Error('QuotaExceededError'); };
    const storage = { ...inner,
      setItem: (k: string, v: string) => k === STORAGE_KEY && v.includes('"attachment.delete"') ? full() : inner.setItem(k, v),
      removeItem: (k: string) => why === 'the file cannot be removed' ? full() : inner.removeItem(k) };
    const t = mockTarget({ store: new Store(storage, () => seedDb(T0)) }), { admin } = await env(t), ids: string[] = [];
    for (let i = 0; i < 2; i++) ids.push((await admin.uploadAttachment(new Blob(['GIF89a......']))).id);
    const same = () => { expect(JSON.parse(inner.getItem(STORAGE_KEY)!)).toEqual(t.store.db); expect(t.store.db.audit_log.filter(a => a.action === 'attachment.delete')).toEqual([]); };
    const made = await admin.createScenario(lists([pic(ids[0])], [])), { id } = made;
    // the empty picture slots of this save are filled after its clean-up
    const saved = await admin.updateScenario(id, lists([pic(ids[1])], []));
    expect(saved.translations.ko.brief_materials).toEqual([pic(ids[1])]);
    expect(made.brief_drawings.length).toBeGreaterThan(0);
    expect(saved.brief_drawings).toEqual(made.brief_drawings);
    expect([saved.translations.ko.problem_drawing, saved.translations.en.solution_drawing]).not.toContain(null);
    same();
    await admin.deleteScenario(id);
    expect((await admin.listScenarios()).map(s => s.id)).not.toContain(id);
    same();
  });
});

describeMock('#213 stored mock DB', () => {
  it('a store saved before the brief materials loads an empty list on both editions', async () => {
    const storage = memoryStorage(), old = seedDb(T0);
    for (const s of old.scenarios) for (const t of [s.translations.ko, s.translations.en]) delete (t as Partial<typeof t>).brief_materials;
    storage.setItem(STORAGE_KEY, JSON.stringify(old));
    const { admin } = await env(mockTarget({ store: new Store(storage, () => seedDb(T0)) }));
    for (const { id } of await admin.listScenarios()) {
      const s = await admin.getScenario(id);
      expect(S.ScenarioAdmin.strict().parse(s)).toEqual(s);
      expect([s.translations.ko.brief_materials, s.translations.en.brief_materials]).toEqual([[], []]);
    }
  });
});

describeMock('A-4 stored compiled prompt, template injection', () => {
  it('PUT on a published scenario stores null; create stamps the injected clock; publish stores compileScenario of the active edition', async () => {
    const t = mockTarget(), { admin } = await env(t), row = (id: string) => t.store.db.scenarios.find(x => x.id === id)!;
    const id = (await admin.listScenarios()).find(s => s.slug === 'seoyeon')!.id;
    await admin.updateScenario(id, ko({ name: '서연이' }));
    expect(row(id).compiled_prompt).toBeNull();
    const created = await admin.createScenario({ ...SEO, lang: 'en' });
    expect(created.created_at).toBe(T0);
    const s = await admin.publishScenario(created.id, { confirmed: [...ALL] });
    expect(row(s.id).compiled_prompt).toEqual(compileScenario(SEO, SEO.translations.en, 'en', TEMPLATES));
  });
  it('c7 FAIL when the two template editions differ in structure', async () => {
    const broken = { ...TEMPLATES, mentor: { ...TEMPLATES.mentor, en: TEMPLATES.mentor.en + '\n{{EXTRA_KEY}}' } };
    const { admin } = await env(mockTarget({ templates: broken }));
    const r = await admin.reviewScenario((await admin.createScenario(SEO)).id);
    expect([statuses(r).c7, r.publishable]).toEqual(['fail', false]);
  });
});

// T181-R1 F1: a turn already in flight on an admin test chat must not write the deleted session back. The server's record_turn
// refuses it (no row, token gone) and the stream ends with error provider_unavailable 'turn expired' (server/src/turn.ts record()).
describeMock('#181 delete while an admin test chat turn is in flight', () => {
  it('the scenario is deleted; the pending turn ends with the expired-turn error and the session and its turns stay absent from the store', async () => {
    const storage = memoryStorage(), store = new Store(storage, () => seedDb(T0));
    const { admin } = await env(mockTarget({ store }));
    const draft = await admin.createScenario(SEO);
    const { session } = await admin.startSession({ scenario_id: draft.id });
    const stream = admin.sendTurn(session.id, { text: '어떻게 계산했니?' })[Symbol.asyncIterator]();
    const first = await stream.next();
    expect(first.done).toBe(false);
    expect(store.db.sessions.find(s => s.id === session.id)?.turn_started_at).toBeTruthy();
    await admin.deleteScenario(draft.id);
    const persisted = () => {
      const db = JSON.parse(storage.getItem(STORAGE_KEY)!) as typeof store.db;
      return { sessions: db.sessions.filter(s => s.id === session.id).length, turns: db.turns.filter(t => t.session_id === session.id).length };
    };
    expect(persisted()).toEqual({ sessions: 0, turns: 0 });
    const rest: { type: string }[] = [];
    for (let r = await stream.next(); !r.done; r = await stream.next()) rest.push(r.value);
    expect(rest.map(e => e.type)).not.toContain('done');
    expect(rest.at(-1)).toEqual({ type: 'error', code: 'provider_unavailable', message: 'turn expired', retryable: true });
    expect(persisted()).toEqual({ sessions: 0, turns: 0 });
    expect([store.db.sessions.filter(s => s.id === session.id), store.db.turns.filter(t => t.session_id === session.id)]).toEqual([[], []]);
    expect((await admin.listAdminSessions({})).map(x => x.id)).not.toContain(session.id);
  });
});

describeMock('A-8 audit rows for scenario.*', () => {
  it('one row after each successful write with {slug} (publish adds lang, delete adds test_session_count); failed writes leave none', async () => {
    const t = mockTarget(), { store } = t, { admin, teacher, adminId } = await env(t);
    const rows = () => store.db.audit_log.filter(r => r.action.startsWith('scenario.'));
    const s = await admin.createScenario(SEO);
    await rejects(admin.createScenario(ko({ misconceptions: [] })), 400, 'validation_failed');
    await admin.updateScenario(s.id, { ...SEO, lang: 'en' });
    await rejects(admin.publishScenario(s.id, { confirmed: ['m1'] }), 422, 'review_failed');
    await admin.publishScenario(s.id, { confirmed: [...ALL] });
    const me = await teacher.signup({ nickname: 'Haneul', password: PW });
    await admin.createGroup({ name: 'A', member_ids: [me.id], scenario_ids: [s.id] });
    await teacher.endSession((await teacher.startSession({ scenario_id: s.id })).session.id);
    await rejects(admin.deleteScenario(s.id), 409, 'scenario_has_sessions');
    const d = await admin.createScenario(SEO);
    await admin.deleteScenario(d.id);
    const e = await admin.createScenario(SEO);
    await admin.endSession((await admin.startSession({ scenario_id: e.id })).session.id);
    await admin.startSession({ scenario_id: e.id });
    await admin.deleteScenario(e.id);
    expect(rows().map(r => [r.action, r.target, r.meta])).toEqual([
      ['scenario.create', s.id, { slug: s.slug }],
      ['scenario.update', s.id, { slug: s.slug }],
      ['scenario.publish', s.id, { slug: s.slug, lang: 'en' }],
      ['scenario.create', d.id, { slug: d.slug }],
      ['scenario.delete', d.id, { slug: d.slug, test_session_count: 0 }],
      ['scenario.create', e.id, { slug: e.slug }],
      ['scenario.delete', e.id, { slug: e.slug, test_session_count: 2 }],
    ]);
    expect(store.db.sessions.filter(x => x.scenario_id === e.id)).toEqual([]);
    expect(store.db.turns.filter(x => !store.db.sessions.some(y => y.id === x.session_id))).toEqual([]);
    for (const r of rows()) expect(S.AuditEntry.parse(r)).toMatchObject({ actor_id: adminId, created_at: T0 });
    expect(JSON.stringify(rows())).not.toContain('updated_at');
  });
});
