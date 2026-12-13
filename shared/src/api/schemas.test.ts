// Contract checks (prototype api-contract/check.ts 2–5) plus the ticket 14·15·18·19·20 additions.
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import providers from '../../providers.json';
import { REFUSED_LISTS } from '../material-cases.ts';
import { ERROR_STATUS, ErrorCode } from './errors.ts';
import { routes } from './routes.ts';
import * as S from './schemas.ts';

const now = '2026-10-28T00:00:00.000Z';
const uuid = '00000000-0000-4000-8000-000000000001';

describe('nickname and password rules (PRD 9)', () => {
  const nickOk = ['하늘쌤', 'ab', 'a_b.c-1', '123456'];
  const nickBad = ['a', 'a@b', 'a@b.c', '1234567', '12345678', 'x'.repeat(17), 'has space'];
  const pwOk = ['abcd1234', 'Pa55word!', 'a1b2c3d4e5'];
  const pwBad = ['abcdefgh', '12345678', 'abc 1234', 'ab12', ''];

  it('accepts and rejects nicknames', () => {
    for (const n of nickOk) expect(S.Nickname.safeParse(n).success, n).toBe(true);
    for (const n of nickBad) expect(S.Nickname.safeParse(n).success, n).toBe(false);
  });
  it('accepts and rejects passwords', () => {
    for (const p of pwOk) expect(S.Password.safeParse(p).success, p).toBe(true);
    for (const p of pwBad) expect(S.Password.safeParse(p).success, p).toBe(false);
  });
  it('passwordChecks agrees with Password on every sample', () => {
    for (const p of [...pwOk, ...pwBad, 'abcd 123', 'ABCDEFG1', '1a']) {
      expect(S.passwordChecks(p).every(Boolean), p).toBe(S.Password.safeParse(p).success);
    }
  });
});

describe('SSE events', () => {
  const turn = { seq: 2, speaker: 'teacher', text: '왜 그렇게 생각했어?', leverage: 'Eliciting', object: null, trigger: null, drawing: null, created_at: now };
  const spec = { v: 1, w: 200, h: 100, shapes: [{ kind: 'rect', x: 10, y: 10, w: 50, h: 30, fill: 'gray' }] };
  const report = { total: 5, reached: true, verdict: 'clean', rows: [{ name: 'Eliciting', desc: '', count: 5, turns: [{ seq: 2, text: '…' }] }], summary: null };
  const samples = [
    { type: 'classification', leverage: 'Eliciting', object: null },
    { type: 'student', text: '음…', final: false },
    { type: 'drawing', spec },
    { type: 'trigger', trigger: 2 },
    { type: 'mentor', text: '이렇게 물어보세요', final: true },
    { type: 'done', ended: false, turns: [turn, { ...turn, seq: 3, speaker: 'student', leverage: null, drawing: spec }] },
    { type: 'done', ended: true, report },
    { type: 'done', ended: true, report: null },
    { type: 'error', code: 'provider_unavailable', message: 'upstream 503', retryable: true },
  ];
  const state = { type: 'state', mis: [1, 0], counts: {}, goal_reached: false, last_trigger: null };

  it('teacher union accepts the samples and rejects malformed done', () => {
    for (const ev of samples) expect(S.SseEvent.safeParse(ev).success, JSON.stringify(ev)).toBe(true);
    expect(S.SseEvent.safeParse({ type: 'done', ended: true, turns: [] }).success).toBe(false);
    expect(S.SseEvent.safeParse({ type: 'drawing', spec: { ...spec, v: 2 } }).success).toBe(false);
    expect(S.Turn.safeParse({ ...turn, drawing: undefined }).success).toBe(false);   // 열은 늘 있다: 그림이 없으면 null(#118)
  });
  it('state event is admin-only (ticket 15)', () => {
    expect(S.SseEvent.safeParse(state).success).toBe(false);
    expect(S.AdminSseEvent.safeParse(state).success).toBe(true);
    for (const ev of samples) expect(S.AdminSseEvent.safeParse(ev).success).toBe(true);
    expect(S.AdminSseEvent.safeParse({ ...state, mis: [3] }).success).toBe(false);
  });
  it('SessionDetail requires turn_limit, AdminSessionDetail requires state', () => {
    const row = { id: uuid, scenario_id: uuid, scenario_name: 'Gabriel', lang: 'en', user_id: uuid, nickname: 'tester1', started_at: now, ended_at: null, goal_reached: false, turn_count: 0 };
    const detail = { session: row, turns: [], report: null, turn_limit: 40 };
    expect(S.SessionDetail.safeParse(detail).success).toBe(true);
    expect(S.SessionDetail.safeParse({ ...detail, turn_limit: undefined }).success).toBe(false);
    expect(S.AdminSessionDetail.safeParse(detail).success).toBe(false);
    const { type: _, ...st } = state;
    expect(S.AdminSessionDetail.safeParse({ ...detail, state: st }).success).toBe(true);
    expect('summary' in S.SessionRow.shape).toBe(false);
    expect('summary' in S.SessionDetail.shape).toBe(false);
  });
});

describe('ScenarioInput misconception alignment', () => {
  const tr = (n: number) => ({ misconceptions: Array.from({ length: n }, () => ({ kw: 'k', h: 'h', c: 'c' })) });
  const input = (n: number) => ({ lang: 'ko', student_prefix: '🦊', mentor_prefix: '🦉', grade: '5', internal: { misconceptions: [{ text: 'm1' }] }, classification: { leverage: [], object: [] }, translations: { ko: tr(n), en: tr(n) } });
  it('refines', () => {
    expect(S.ScenarioInput.safeParse(input(1)).success).toBe(true);
    expect(S.ScenarioInput.safeParse(input(2)).success).toBe(false);
  });
});

describe('audit log (ticket 20)', () => {
  const entry = { id: uuid, actor_id: null, action: 'auth.login_failed', target: 'tester1', meta: { realm: 'teacher' }, created_at: now };
  it('AuditAction is the ticket-20 list verbatim, plus the attachment actions (#215)', () => {
    expect(S.AuditAction.options).toEqual([
      'scenario.create', 'scenario.update', 'scenario.publish', 'scenario.delete',
      'group.create', 'group.update', 'group.delete',
      'user.create', 'user.password_reset', 'user.delete',
      'ai.update', 'admin.password_reset', 'auth.login_failed', 'auth.password_change',
      'attachment.upload', 'attachment.delete',
    ]);
  });
  it('AuditEntry has no updated_at', () => {
    expect(S.AuditEntry.safeParse(entry).success).toBe(true);
    expect(S.AuditEntry.safeParse({ ...entry, updated_at: now }).success).toBe(false);
    expect(S.AuditEntry.safeParse({ ...entry, action: 'auth.login' }).success).toBe(false);
  });
});

describe('providers.json (ticket 18)', () => {
  const file = {
    openai: { name: 'OpenAI', param: 'reasoning.effort', efforts: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'],
      models: [
        { id: 'gpt-6-astra', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], recommended: true },
        { id: 'gpt-6.1-sol', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'gpt-6-sol', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'gpt-6-luna', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'gpt-5.6-terra', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'gpt-5.6-luna', efforts: ['none', 'low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'gpt-5.5', efforts: ['none', 'low', 'medium', 'high', 'xhigh'], default_effort: 'medium' }] },
    anthropic: { name: 'Anthropic', param: 'output_config.effort', efforts: ['low', 'medium', 'high', 'xhigh', 'max'],
      models: [
        { id: 'claude-fable-5-1', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high', recommended: true },
        { id: 'claude-opus-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' },
        { id: 'claude-sonnet-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'high' },
        { id: 'claude-haiku-5-5', efforts: ['low', 'medium', 'high', 'xhigh', 'max'], default_effort: 'medium' }] },
    gemini: { name: 'Google Gemini', param: 'generation_config.thinking_level', efforts: ['minimal', 'low', 'medium', 'high'],
      models: [
        { id: 'gemini-4-argon', efforts: ['low', 'medium', 'high'], default_effort: 'medium', recommended: true },
        { id: 'gemini-3.8-flash', efforts: ['low', 'medium', 'high'], default_effort: 'medium' },
        { id: 'gemini-3.6-flash', efforts: ['minimal', 'low', 'medium', 'high'], default_effort: 'medium' },
        { id: 'gemini-3.5-flash-lite', efforts: ['minimal', 'low', 'medium', 'high'], default_effort: 'minimal' }] },
  };
  it('parses the ticket-18 file', () => expect(S.ProvidersFile.safeParse(file).success).toBe(true));
  it('rejects default_effort outside efforts, a model effort outside the provider set, two recommended', () => {
    const bad = structuredClone(file); bad.openai.models[1].default_effort = 'none';
    expect(S.ProvidersFile.safeParse(bad).success).toBe(false);
    const bad2 = structuredClone(file); bad2.gemini.models[0].efforts.push('max');
    expect(S.ProvidersFile.safeParse(bad2).success).toBe(false);
    const bad3 = structuredClone(file); bad3.anthropic.models[1].recommended = true;
    expect(S.ProvidersFile.safeParse(bad3).success).toBe(false);
    const { gemini: _, ...two } = file;
    expect(S.ProvidersFile.safeParse(two).success).toBe(false);
  });
});

describe('key prefix → provider and mask (D-20, #64)', () => {
  const AQ = 'AQ.Ab' + 'cdefghijklmnopqrstuvwxyz0123456789ABCDEF' + 'wxyz', AIZA = 'AIzaSyabcdefghijklmnopqrstuvwxyz012345GGGG';
  it('AQ. auth keys and AIza keys are gemini; sk-ant- is anthropic before sk-; unknown is null', () => {
    expect(S.detectProvider(AQ)).toBe('gemini');
    expect(S.detectProvider(`  ${AQ}\n`)).toBe('gemini');
    expect(S.detectProvider(AIZA)).toBe('gemini');
    expect(S.detectProvider('sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123WXYZ')).toBe('anthropic');
    expect(S.detectProvider('sk-proj-abcdefghijklmnopqrstuv9876')).toBe('openai');
    for (const k of ['AQAbcdefghijklmnopqrstuvwxyz0123', 'aq.Abcdefghijklmnopqrstuvwxyz', '', '   ', 'pk-unknown-0000000000']) expect(S.detectProvider(k), k).toBeNull();
  });
  it('maskKey keeps the AQ. prefix and the last 4 characters, never the middle', () => {
    expect(S.maskKey(AQ)).toBe('AQ.…wxyz');
    expect(S.maskKey(AQ)).not.toContain('Ab');
    expect(S.maskKey(AIZA)).toBe('AIza…GGGG');
  });
});

describe('error codes', () => {
  it('every ErrorCode has an HTTP status', () => {
    expect(Object.keys(ERROR_STATUS).sort()).toEqual([...ErrorCode.options].sort());
    expect(ERROR_STATUS.invalid_credentials).toBe(401);
    expect(ERROR_STATUS.nickname_taken).toBe(409);
    expect(ERROR_STATUS.validation_failed).toBe(400);
    expect([ERROR_STATUS.attachment_too_large, ERROR_STATUS.attachment_type, ERROR_STATUS.storage_unavailable]).toEqual([413, 415, 503]);
  });
  it('route error lists use known codes', () => {
    for (const r of routes) for (const e of r.errors) expect(ErrorCode.options, `${r.method} ${r.path}`).toContain(e);
  });
});

describe('route table', () => {
  it('has 41 unique rows under /api/', () => {
    expect(routes).toHaveLength(41);
    const keys = routes.map(r => `${r.method} ${r.path}`);
    expect(new Set(keys).size).toBe(41);
    for (const r of routes) expect(r.path.startsWith('/api/')).toBe(true);
  });
  it('/api/admin/* is admin-only except the admin login', () => {
    for (const r of routes.filter(r => r.path.startsWith('/api/admin/'))) {
      expect(r.realm === 'admin' || r.path === '/api/admin/auth/login', `${r.method} ${r.path}`).toBe(true);
    }
  });
  it('has the providers row and the admin session detail (tickets 15, 18)', () => {
    const find = (m: string, p: string) => routes.find(r => r.method === m && r.path === p);
    expect(find('GET', '/api/admin/ai/providers')).toMatchObject({ realm: 'admin', response: S.ProvidersFile, errors: [] });
    expect(find('GET', '/api/admin/sessions/:id')?.response).toBe(S.AdminSessionDetail);
    expect(find('POST', '/api/sessions/:id/turns')?.errors).toContain('turn_limit_reached');
  });
});

describe('drawing preview body (#117)', () => {
  it('caps the trimmed description at DRAWING_DESCRIPTION_MAX = 2000', () => {
    expect(S.DRAWING_DESCRIPTION_MAX).toBe(2000);
    expect(S.DrawingPreviewBody.safeParse({ description: ` ${'x'.repeat(2000)} `, lang: 'ko' }).success).toBe(true);
    expect(S.DrawingPreviewBody.safeParse({ description: 'x'.repeat(2001), lang: 'ko' }).success).toBe(false);
  });
});

// #162 (R1 F1): the AI settings notice says the raw key never reaches responses, audit records or logs. A key pasted into the
// model field would, so the body schema refuses it: a model holding the submitted key, or any key-shaped model (a key prefix).
// The refusal is an issue on `model` that does not carry the value. Every listed model id and ordinary custom ids still pass.
describe('AiRoleInput: the model is not a key (#162)', () => {
  const KEYS = ['sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123WXYZ', 'sk-proj-abcdefghijklmnopqrstuv9876', 'sk-plainopenai0000LAST',
    'AIzaSyabcdefghijklmnopqrstuvwxyz012345GGGG', 'AQ.Ab' + 'cdefghijklmnopqrstuvwxyz0123456789ABCDEF' + 'wxyz'];
  const refused = (body: Record<string, unknown>, value: string) => {
    const r = S.AiRoleInput.safeParse(body);
    expect(r.success, JSON.stringify(body)).toBe(false);
    expect(r.error!.issues.map(i => i.path), JSON.stringify(body)).toEqual([['model']]);
    expect(JSON.stringify(r.error!.issues)).not.toContain(value);
  };
  it('the submitted key pasted as the model, alone, padded or inside other text, is refused', () => {
    for (const key of KEYS) for (const model of [key, ` ${key}\n`, `model-${key}`, `x${key}y`]) refused({ key_source: 'own', api_key: key, model, effort: null }, key);
    refused({ key_source: 'own', api_key: `  ${KEYS[0]} `, model: `m/${KEYS[0]}`, effort: 'low' }, KEYS[0]!);
  });
  it('a key-shaped model is refused with no new key, with a different key, and when the key is shared', () => {
    for (const key of KEYS) {
      refused({ key_source: 'own', model: key, effort: null }, key);
      refused({ key_source: 'own', model: ` ${key}`, effort: null }, key);
      refused({ key_source: 'own', api_key: KEYS.find(k => k !== key), model: key, effort: null }, key);
      refused({ key_source: 'student', model: key, effort: null }, key);
    }
  });
  it('every model id in providers.json and ordinary custom ids pass, with or without a key', () => {
    const listed = Object.values(providers).flatMap(p => p.models.map(m => m.id));
    expect(listed.length).toBeGreaterThan(10);
    for (const model of [...listed, 'gpt-custom-typo', 'o3-mini', 'claude-3-7-sonnet-latest', 'gemini-2.5-pro', 'models/gemini-4-neon', 'my-sk-model', 'x'])
      for (const api_key of [undefined, ...KEYS]) expect(S.AiRoleInput.safeParse({ key_source: 'own', api_key, model, effort: null }).success, `${model} ${api_key}`).toBe(true);
  });
});

// #211 (ADR-0007): one slot is null (not yet) | {spec, source} | {removed: true}. The teacher sees only the spec.
describe('brief drawing slots', () => {
  const spec = { v: 1, w: 200, h: 100, shapes: [{ kind: 'rect', x: 10, y: 10, w: 50, h: 30, fill: 'gray' }] };
  const problem = { spec, source: { problem: 'P?' } }, solution = { spec, source: { problem: 'P?', student_solution: 'S!' } };
  it('a save body without a slot key parses as null and is remembered as not sent; a null or removed slot is sent', () => {
    const body = { lang: 'ko', student_prefix: '', mentor_prefix: '', grade: '5', internal: {}, classification: { leverage: [], object: [] }, translations: { ko: { problem_drawing: null }, en: { solution_drawing: { removed: true } } } };
    const s = S.ScenarioInput.parse(body), sent = (b: typeof s) => (['ko', 'en'] as const).flatMap(lang => (['problem', 'solution'] as const).filter(kind => S.briefSent(b)({ lang, kind })).map(kind => `${lang} ${kind}`));
    expect([s.translations.ko, s.translations.en].map(x => [x.problem_drawing, x.solution_drawing])).toEqual([[null, null], [null, { removed: true }]]);
    expect(sent(s)).toEqual(['ko problem', 'en solution']);
    expect(sent(S.ScenarioInput.parse(s))).toEqual(['ko problem', 'ko solution', 'en problem', 'en solution']);   // the editor sends what it parsed, so it sends every key
  });
  it('a translation without the keys (an older client or seed file) reads "not yet"', () => {
    expect(S.Translation.parse({})).toMatchObject({ problem_drawing: null, solution_drawing: null });
  });
  it('accepts the three values and keeps them as they are', () => {
    for (const t of [{ problem_drawing: problem, solution_drawing: solution }, { problem_drawing: { removed: true }, solution_drawing: { removed: true } }, { problem_drawing: null, solution_drawing: null }])
      expect(S.Translation.parse(t)).toMatchObject(t);
  });
  it('refuses every other shape', () => {
    for (const bad of [{}, { spec }, { source: { problem: 'P?' } }, { ...problem, removed: true }, { removed: false }, { ...problem, extra: 1 }, { spec: { ...spec, v: 2 }, source: { problem: 'P?' } }, solution])
      expect(S.Translation.safeParse({ problem_drawing: bad }).success, JSON.stringify(bad)).toBe(false);
    for (const bad of [problem, { spec, source: { ...solution.source, goal: 'g' } }])
      expect(S.Translation.safeParse({ solution_drawing: bad }).success, JSON.stringify(bad)).toBe(false);
  });
  it('scenarioPublic gives the spec of the edition, and null for a removed and an empty slot', () => {
    const s = { ...S.ScenarioInput.parse({ lang: 'ko', student_prefix: '', mentor_prefix: '', grade: '5', internal: {}, classification: { leverage: [], object: [] },
      translations: { ko: { problem_drawing: problem, solution_drawing: solution }, en: { problem_drawing: { removed: true } } } }), id: uuid, slug: 's', created_at: now, updated_at: now };
    const ko = S.scenarioPublic(s), en = S.scenarioPublic(s, 'en');
    expect(S.ScenarioPublic.parse(ko)).toMatchObject({ problem_drawing: spec, solution_drawing: spec });
    expect(S.ScenarioPublic.parse(en)).toMatchObject({ problem_drawing: null, solution_drawing: null });
    expect(JSON.stringify([ko, en])).not.toMatch(/source|removed/);
  });
});

// #213 (ADR-0008): one list per edition. The item rules themselves are in materials.test.ts.
describe('brief materials of an edition', () => {
  const body = (ko: object, en: object) => ({ lang: 'ko', student_prefix: '', mentor_prefix: '', grade: '5', internal: {}, classification: { leverage: [], object: [] }, translations: { ko, en } });
  const ko = [{ kind: 'image', section: 'problem', url: 'https://example.org/ko.png', text: '막대' }], en = [{ kind: 'video', section: 'situation', url: 'https://youtu.be/dQw4w9WgXcQ', text: '' }];
  it('an edition without the key (an older client or seed file) reads an empty list', () => {
    expect(S.Translation.parse({}).brief_materials).toEqual([]);
    const s = S.ScenarioInput.parse(body({}, {}));
    expect([s.translations.ko.brief_materials, s.translations.en.brief_materials]).toEqual([[], []]);
  });
  it('a save keeps each edition its own list', () => {
    const s = S.ScenarioInput.parse(body({ brief_materials: ko }, { brief_materials: en }));
    expect([s.translations.ko.brief_materials, s.translations.en.brief_materials]).toEqual([ko, en]);
  });
  it.each(REFUSED_LISTS)('a save is refused with: $name', ({ list, at, code }) => {
    const issues = S.ScenarioInput.safeParse(body({ brief_materials: list }, {})).error?.issues.map(i => ({ code: i.code, path: i.path.map(String) }));
    expect(issues).toContainEqual({ code, path: ['translations', 'ko', 'brief_materials', ...at] });
  });
  it('a file picture (#215) is saved, and scenarioPublic gives it for the edition that has it', () => {
    const file = [{ kind: 'image_file', section: 'solution', file: `${uuid}.png`, text: 'Two bars' }];
    const s = { ...S.ScenarioInput.parse(body({ brief_materials: file }, { brief_materials: en })), id: uuid, slug: 's', created_at: now, updated_at: now };
    expect([S.ScenarioPublic.parse(S.scenarioPublic(s)), S.ScenarioPublic.parse(S.scenarioPublic(s, 'en'))].map(p => p.brief_materials)).toEqual([file, en]);
  });
  it('an edition whose list key was not in the body is remembered as not sent; an empty list is sent (#215)', () => {
    const sent = (b: z.infer<typeof S.ScenarioInput>) => (['ko', 'en'] as const).filter(S.materialsSent(b));
    const s = S.ScenarioInput.parse(body({}, { brief_materials: [] }));
    expect(sent(s)).toEqual(['en']);
    expect(sent(S.ScenarioInput.parse(s))).toEqual(['ko', 'en']);   // the editor sends what it parsed, so it sends both
  });
  it('scenarioPublic gives the list of the edition', () => {
    const s = { ...S.ScenarioInput.parse(body({ brief_materials: ko }, { brief_materials: en })), id: uuid, slug: 's', created_at: now, updated_at: now };
    expect([S.ScenarioPublic.parse(S.scenarioPublic(s)), S.ScenarioPublic.parse(S.scenarioPublic(s, 'en'))].map(p => p.brief_materials)).toEqual([ko, en]);
  });
});
