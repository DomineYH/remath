// #229: the summary call does not receive the category named exactly `Other` (greetings, help requests to the mentor, turns the server could
// not classify): the model sees counts only, so it read `Other` turns as turns to cut. The verdict, the per-turn counts and the stored
// report stay as they were. The verdicts in S4 were read from the verdict rule at 387b137.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { describe, expect, it } from 'vitest';
import { mockProvider, reportInput, runTurn, sessionReport, type Bots, type CompleteRequest, type Criteria, type Provider, type SessionState, type TurnEvent } from './index.ts';

type Lang = 'ko' | 'en';
type Counts = Record<string, number>;
const LANGS = ['ko', 'en'] as const;
const STANDARD = ['Eliciting', 'Extending', 'Taking Over', 'Other'];
const CUSTOM: Criteria = { leverage: ['Probing', 'Telling', 'Other'].map(name => ({ name, desc: `${name} desc`, ex: '' })), object: [] };
const mock = { provider: mockProvider, model: 'mock', effort: null };
const bots: Bots = { student: mock, analysis: mock, mentor: mock };
const compiled = { student: '<student system>', analysis: '<analysis system>', mentor: '<mentor system>' };

/** Ends a session that has these counts. `seen` holds the analysis requests; the MOCK answers them, so `summary` is the MOCK summary. */
async function end(lang: Lang, counts: Counts, criteria: Criteria = gabriel.classification) {
  const seen: CompleteRequest[] = [], events: TurnEvent[] = [];
  const capture: Provider = { ...mockProvider, complete(req) { seen.push(req); return mockProvider.complete(req); } };
  const state: SessionState = { mis: [2, 1, 0], counts, goalReached: false, takeOverCount: counts['Taking Over'] ?? 0 };
  for await (const e of runTurn({ bots: { ...bots, analysis: { ...mock, provider: capture } }, compiled, criteria, tr: gabriel.translations[lang], lang, state, history: [], text: 'END SESSION' })) events.push(e);
  const done = events.find(e => e.type === 'done');
  return { seen, message: seen[0].messages[0].content, summary: done?.summary, after: done?.state.counts };
}
const HEAD = '[REPORT]\n';
const body = (message: string) => { expect(message.startsWith(HEAD)).toBe(true); return JSON.parse(message.slice(HEAD.length)); };

describe('the summary input leaves out the category Other (#229)', () => {
  for (const lang of LANGS) {
    const counts = { Eliciting: 6, Extending: 5, 'Taking Over': 1, Other: 2 };
    it(`S1 ${lang}: at 6/5/1/2 the one [REPORT] message has no "Other" and the verdict is mixed; the MOCK context is the same object`, async () => {
      const { seen, message } = await end(lang, counts);
      expect(seen).toHaveLength(1);
      expect(seen[0].messages).toHaveLength(1);
      expect(message).not.toContain('Other');
      const report = { names: ['Eliciting', 'Extending', 'Taking Over'], counts: { Eliciting: 6, Extending: 5, 'Taking Over': 1 }, verdict: 'mixed' };
      expect(body(message)).toEqual(report);
      expect(seen[0].context).toEqual({ role: 'analysis', lang, purpose: 'report', report });
    });
    it(`S1 ${lang}: sessions that differ only in the Other count send the same request`, async () => {
      const base = await end(lang, counts);
      for (const other of [{ ...counts, Other: 9 }, { Other: 4, Eliciting: 6, Extending: 5, 'Taking Over': 1 }, { Eliciting: 6, Extending: 5, 'Taking Over': 1 }]) {
        const { seen, message } = await end(lang, other);
        expect(message).toBe(base.message);
        expect(seen[0].context).toEqual(base.seen[0].context);
      }
    });
    it(`S1 ${lang}: the session state keeps its Other count`, async () => {
      expect((await end(lang, counts)).after).toEqual({ Eliciting: 6, Extending: 5, 'Taking Over': 1, Other: 2 });
    });
    it(`S2 ${lang}: a session with only Other turns sends empty counts and the verdict none`, async () => {
      expect(body((await end(lang, { Other: 2 })).message)).toEqual({ names: ['Eliciting', 'Extending', 'Taking Over'], counts: {}, verdict: 'none' });
    });
  }
  it.each([
    ['ko', '아직 발문이 거의 없었어요. 다음 세션에서는 학생의 그림과 풀이에 대해 먼저 물어보는 것으로 시작해 보세요.'],
    ['en', "You asked very few questions this time. Next session, start by asking about the student's drawing and solution."],
  ] as const)('S2 %s: the MOCK summary of a session with only Other turns is the sentence for none', async (lang, sentence) => {
    expect((await end(lang, { Other: 2 })).summary).toBe(sentence);
  });
  it.each([
    ['ko', '이번 세션의 발문 분포는 Probing 2회, Telling 0회입니다. 각 분류의 설명과 비교하며 발문 흐름을 돌아보세요.'],
    ['en', "Your questions this session: Probing ×2, Telling ×0. Compare them with each category's description and look back at how your questioning flowed."],
  ] as const)('S3 %s: with non-standard criteria the MOCK distribution sentence lists the categories without Other', async (lang, sentence) => {
    const { message, summary } = await end(lang, { Probing: 2, Other: 3 }, CUSTOM);
    expect(body(message).verdict).toBe('dist');
    expect(summary).toBe(sentence);
  });
});

describe('S4 reportInput: the verdict stays, Other leaves the returned names and counts (#229)', () => {
  const custom = ['Probing', 'Telling', 'Other'];
  const standard: [Counts, string][] = [
    [{}, 'none'],
    [{ Other: 2 }, 'none'],
    [{ Eliciting: 4, Extending: 5, Other: 2 }, 'clean'],
    [{ Eliciting: 6, Extending: 5, 'Taking Over': 1, Other: 2 }, 'mixed'],
    [{ Eliciting: 1, 'Taking Over': 2, Other: 1 }, 'heavy'],
    [{ Eliciting: 1, Other: 9 }, 'clean'],
  ];
  const without = (counts: Counts) => { const rest = { ...counts }; delete rest.Other; return rest; };
  const table: [string[], Counts, string][] = [
    ...standard.map(([counts, verdict]): [string[], Counts, string] => [STANDARD, counts, verdict]),
    ...standard.map(([counts, verdict]): [string[], Counts, string] => [STANDARD.slice(0, 3), without(counts), verdict]),
    [custom, {}, 'dist'],
    [custom, { Probing: 1, Other: 3 }, 'dist'],
    [['Other'], {}, 'dist'],
    [['Other'], { Other: 3 }, 'dist'],
    [['Eliciting', 'Probing', 'Other'], { Probing: 2, Other: 1 }, 'none'],
  ];
  it.each(table)('%j %j: verdict %s', (names, counts, verdict) => {
    expect(reportInput(names, counts).verdict).toBe(verdict);
  });
  it.each(table)('%j %j: no Other in the returned names and counts, the rest in order, the arguments untouched', (names, counts) => {
    const given = JSON.stringify([names, counts]);
    const r = reportInput(names, counts);
    expect(r.names).toEqual(names.filter(n => n !== 'Other'));
    expect(Object.entries(r.counts)).toEqual(Object.entries(counts).filter(([n]) => n !== 'Other'));
    expect(JSON.stringify([names, counts])).toBe(given);
  });
});

describe('S5 the stored report keeps its Other row (#229)', () => {
  it('a 6/5/1/2 session: the Other row with its two turns, total 14, verdict mixed', () => {
    const order = ['Other', ...Array(6).fill('Eliciting'), ...Array(5).fill('Extending'), 'Taking Over', 'Other'] as string[];
    const turns = order.map((leverage, i) => ({ seq: 2 * i + 2, speaker: 'teacher', text: `q${i + 1}`, leverage }));
    const r = sessionReport(gabriel.classification.leverage, turns, false, null);
    expect(r?.rows.map(x => [x.name, x.count])).toEqual([['Eliciting', 6], ['Extending', 5], ['Taking Over', 1], ['Other', 2]]);
    expect(r?.rows[3].turns).toEqual([{ seq: 2, text: 'q1' }, { seq: 28, text: 'q14' }]);
    expect([r?.total, r?.verdict]).toEqual([14, 'mixed']);
  });
});
