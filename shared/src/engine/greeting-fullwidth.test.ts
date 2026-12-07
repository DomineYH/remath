// #179: full-width / CJK punctuation (？！，．～。、〜) reads as its half-width form in the step the greeting-only and help-request
// checks share, and an emoji run (Extended_Pictographic + VS16 / ZWJ / skin tone) is a separator for the greeting-only check.
// Everything else in the #100 rule stays: at least one social phrase, any unknown word, number or symbol makes it false.
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import { describe, expect, it } from 'vitest';
import { feelingFor } from './feeling.ts';
import { isGreetingOnly, isHelpRequest, judgeTurn, mockProvider, mockText, runTurn, type Bots, type Lang, type SessionState, type Translation } from './index.ts';

const NAME = { ko: '지우', en: 'Noah' } as const;

describe('greeting-only turn with full-width punctuation and emoji (#179)', () => {
  const greetings: Record<Lang, string[]> = {
    ko: ['지우야 안녕？', '지우야 안녕！', '안녕 지우야 👋', '안녕～', '안녕，지우야', '안녕． 지우야', '안녕。', '안녕、지우야', '안녕👋', '안녕 지우야👋🏻', '지우야👋 안녕', '안녕하세요 😊 선생님이에요', '지우야 안녕〜'],
    en: ['Hi Noah 👋', 'Hi Noah! 😊', 'Hi Noah？', 'Hi，Noah！', 'Hi Noah～', 'Hi Noah👋', '👋 Hi Noah', 'Hi 👋 Noah', 'Hi Noah 👋🏽', 'Hi Noah ❤️', 'Hi Noah 👨‍👩‍👧', 'Hi Noah 👋👋 😊!'],
  };
  const notGreetings: Record<string, [string, Lang][]> = {
    'content follows': [['지우야 안녕？ 몇 조각이야？', 'ko'], ['안녕 👋 몇 조각이야?', 'ko'], ['안녕！ 3+2？', 'ko'], ['안녕 🍕 3', 'ko'],
      ['Hi Noah 👋 which table gets more?', 'en'], ['Hi Noah？ Which table gets more？', 'en'], ['Hi Noah 👋 3+2', 'en']],
    'no social phrase': [['👋', 'ko'], ['👋', 'en'], ['👋!', 'ko'], ['👋!', 'en'], ['？！', 'ko'], ['？！', 'en']],
    'an emoji does not split a word': [['Hi👋there', 'en'], ['안녕👋하준', 'ko']],
    'shapes outside this issue': [['Hi Noah 🇰🇷', 'en'], ['Hi Noah 1️⃣', 'en'], ['Hi Noah :)', 'en'], ['안녕 ㅎㅎ', 'ko'], ['안녕 ^^', 'ko']],
  };
  for (const lang of ['ko', 'en'] as const) for (const text of greetings[lang])
    it(`${lang}: ${JSON.stringify(text)} is greeting-only`, () => expect(isGreetingOnly(text, lang, NAME[lang])).toBe(true));
  for (const [group, rows] of Object.entries(notGreetings)) for (const [text, lang] of rows)
    it(`${group} · ${lang}: ${JSON.stringify(text)} is not greeting-only`, () => expect(isGreetingOnly(text, lang, NAME[lang])).toBe(false));
});

describe('a whole turn with full-width punctuation and emoji (#179, seeds 지우 ko, 노아 en)', () => {
  const seeds = { jiwoo, noah };
  type Seed = keyof typeof seeds;
  const mock = { provider: mockProvider, model: 'mock', effort: null };
  const bots: Bots = { student: mock, analysis: mock, mentor: mock };
  const compiled = { student: '', analysis: '<analysis system>', mentor: '' };
  const tr = (seed: Seed, lang: Lang) => seeds[seed].translations[lang] as Translation;
  const st0 = (t: Translation): SessionState => ({ mis: t.misconceptions.map(() => 0), counts: {}, goalReached: false, takeOverCount: 0 });
  /** The MOCK student's greeting line: what it says when given the greet directive. */
  const greetReply = (t: Translation, lang: Lang, text: string) => mockText({ system: '', messages: [], model: 'mock',
    context: { role: 'student', lang, teacherText: text, leverage: null, directive: { kind: 'greet', text: '' }, goalReached: false, lines: { greet: t.greet, chars: t.chars, elicit: t.elicit, name: t.name } } });
  async function mockTurn(seed: Seed, lang: Lang, text: string) {
    const t = tr(seed, lang);
    let reply: string | undefined, leverage: string | null | undefined;
    for await (const ev of runTurn({ bots, compiled, criteria: seeds[seed].classification, tr: t, lang, state: st0(t), history: [{ speaker: 'student', text: t.greet }], text })) {
      if (ev.type === 'student' && ev.final) reply = ev.text;
      if (ev.type === 'classification') leverage = ev.cls?.leverage ?? null;
    }
    return { reply, leverage };
  }
  for (const [seed, lang, text] of [['jiwoo', 'ko', '지우야 안녕？'], ['noah', 'en', 'Hi Noah 👋']] as const) {
    it(`${seed} · ${lang}: ${JSON.stringify(text)} gets the greet directive, the MOCK greeting line and classification Other`, async () => {
      const t = tr(seed, lang);
      expect(judgeTurn(text, lang, null, t, st0(t))).toEqual({ kind: 'turn', directive: { kind: 'greet', text: '' }, trigger: null, state: st0(t) });
      const m = await mockTurn(seed, lang, text);
      expect(m.reply).toBe(greetReply(t, lang, text));
      expect(m.leverage).toBe('Other');
    });
  }
  it('jiwoo · ko: "지우야 안녕？ 몇 조각이야？" gets no greet directive', () => {
    const t = tr('jiwoo', 'ko'), j = judgeTurn('지우야 안녕？ 몇 조각이야？', 'ko', null, t, st0(t));
    expect(j.kind === 'turn' ? j.directive?.kind : j.kind).not.toBe('greet');
  });
  for (const [text, lang] of [['Hi Noah 👋', 'en'], ['지우야 안녕？', 'ko']] as const)
    it(`feelingFor gives no feeling to ${JSON.stringify(text)} without a trigger`, () =>
      expect(feelingFor({ text, leverage: 'Other', trigger: null, lang, name: NAME[lang] })).toBeNull());
});

describe('help request with full-width punctuation (#179)', () => {
  for (const [text, lang] of [['도와주세요？', 'ko'], ['도와주세요！', 'ko'], ['도와주세요。', 'ko'], ['힌트 좀 주세요～', 'ko'], ['힌트 좀 주세요〜', 'ko'], ['Help！', 'en'], ['Please help？', 'en'], ['Help me！', 'en']] as const)
    it(`${lang}: ${JSON.stringify(text)} is a help request`, () => expect(isHelpRequest(text, lang)).toBe(true));
});
