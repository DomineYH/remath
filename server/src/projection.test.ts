// 투영 (E-19, M-10): Data API 조인 결과 → 목 projection.ts 와 같은 응답 모양.
import * as S from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { SCENARIO_SELECT, SESSION_SELECT, toAdmin, toSummary, userRow, type ScenarioDbRow } from './projection.ts';

const G1 = '11111111-1111-4111-8111-111111111111', G2 = '22222222-2222-4222-8222-222222222222';
const SA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', SB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const T = '2026-10-28T00:00:00.000Z';
const tr = (lang: 'ko' | 'en', name: string) => ({
  lang, name, description: '', problem: `${name} problem`, chars: '', greet: '', aha: '', t1: '', t2: '', t3: '',
  confused: [], elicit: [], misconceptions: [{ kw: 'x', h: 'h', c: 'c' }], situation: `${name} situation`, student_solution: `${name} solution`,
  problem_drawing: null, solution_drawing: null, brief_materials: [],
});
const row: ScenarioDbRow = {
  id: SA, slug: 'scenario-aaaaaaaa', status: 'published', lang: 'ko', student_prefix: '🙂', mentor_prefix: '', grade: '3',
  internal: S.Internal.parse({ misconceptions: [{ text: 'm' }] }), classification: { leverage: [{ name: 'L', desc: '', ex: '' }], object: [] },
  compiled_prompt: { student: 'secret', analysis: null, mentor: 'secret' }, created_at: T, updated_at: T,
  scenario_translations: [tr('en', 'Noah'), tr('ko', '노아')],
  group_scenarios: [{ groups: { id: G1, name: 'A반' } }],
  sessions: [{ count: 3 }], test_sessions: [{ count: 1 }],
};

describe('scenario projection', () => {
  it('ScenarioAdmin has no compiled_prompt, inlines ko/en translations and joins groups, session_count and teacher_session_count', () => {
    const a = toAdmin(row);
    expect(Object.keys(a).sort()).toEqual(['classification', 'created_at', 'grade', 'groups', 'id', 'internal', 'lang', 'mentor_prefix',
      'session_count', 'slug', 'status', 'student_prefix', 'teacher_session_count', 'translations', 'updated_at']);
    expect(a.translations.ko.name).toBe('노아');
    expect(a.translations.en).not.toHaveProperty('lang');
    expect(a.translations.ko).toMatchObject({ situation: '노아 situation', student_solution: '노아 solution' });
    expect(a.groups).toEqual([{ id: G1, name: 'A반' }]);
    expect(a.session_count).toBe(3);
    expect(a).toMatchObject({ teacher_session_count: 2 });
    expect(S.ScenarioAdmin.strict().parse(a)).toEqual(a);
  });

  // #181: test_sessions = the same scenario's sessions embedded again under an alias the admin routes filter to the actor (the one admin).
  it('SCENARIO_SELECT embeds the session count twice: all sessions and the test_sessions alias', () => {
    expect(SCENARIO_SELECT).toMatch(/(^|[\s,])sessions\(count\)/);
    expect(SCENARIO_SELECT).toContain('test_sessions:sessions(count)');
  });

  it('teacher_session_count = session_count − test_sessions: one teacher and one admin session give 2/1 in detail and summary', () => {
    const mixed = { ...row, sessions: [{ count: 2 }], test_sessions: [{ count: 1 }] };
    expect(toAdmin(mixed)).toMatchObject({ session_count: 2, teacher_session_count: 1 });
    expect(toSummary(mixed)).toMatchObject({ session_count: 2, teacher_session_count: 1 });
    for (const [all, test, teacher] of [[1, 1, 0], [1, 0, 1], [0, 0, 0]]) {
      const r = { ...row, sessions: [{ count: all }], test_sessions: [{ count: test }] };
      for (const x of [toAdmin(r), toSummary(r)]) expect(x, `${all}/${test}`).toMatchObject({ session_count: all, teacher_session_count: teacher });
    }
  });

  it('SCENARIO_SELECT reads every Translation key of each edition, so a save reads back what it wrote (#110)', () => {
    const cols = SCENARIO_SELECT.match(/scenario_translations\(([^)]*)\)/)![1].split(', ');
    expect(cols.sort()).toEqual(['lang', ...Object.keys(S.Translation.shape)].sort());
  });

  it('a scenario missing a translation row still projects, with an empty text set for that lang', () => {
    expect(toSummary({ ...row, scenario_translations: [] })).toMatchObject({ name: '', problem: '' });
  });

  it('ScenarioSummary uses the active lang texts and counts', () => {
    expect(toSummary(row)).toMatchObject({ name: '노아', problem: '노아 problem', misconception_count: 1,
      classification_count: { leverage: 1, object: 0 }, session_count: 3, teacher_session_count: 2 });
    expect(S.ScenarioSummary.strict().parse(toSummary(row))).toEqual(toSummary(row));
  });
});

describe('user projection', () => {
  it('scenario_count counts distinct scenarios across the groups a teacher belongs to', () => {
    const u = userRow({
      id: SA, nickname: 'kim', created_at: T, pw_updated_at: T, sessions: [{ count: 2 }],
      group_members: [
        { groups: { id: G1, name: 'A', group_scenarios: [{ scenario_id: SA }, { scenario_id: SB }] } },
        { groups: { id: G2, name: 'B', group_scenarios: [{ scenario_id: SB }] } },
      ],
    });
    expect(u).toEqual({ id: SA, nickname: 'kim', groups: [{ id: G1, name: 'A' }, { id: G2, name: 'B' }], scenario_count: 2,
      session_count: 2, created_at: T, pw_updated_at: T });
  });
});

describe('SESSION_SELECT (ADR-0003 규칙 4 예외)', () => {
  it('embeds scenarios only for translation names, never internal or compiled_prompt', () => {
    expect(SESSION_SELECT).not.toMatch(/internal|compiled_prompt/);
    expect(SESSION_SELECT).toContain('scenario:scenarios!inner(scenario_translations(lang, name))');
  });
});
