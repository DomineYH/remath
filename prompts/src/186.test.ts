// #186: the end summary must not mention the goal or whether the student reached it, in either language. The compiled analysis prompt's
// summary section (C) no longer says the input carries whether the goal was reached, and its rule (END_RULE) gains one line that forbids
// mentioning the goal or reaching it, before the "sentences only" line. Every older END_RULE line stays byte-identical: OLD_RULE below is
// the 4f2ffb1 text, and the new line is the one the work order T186-I1 decided.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import noah from '@remath/seed/scenarios/noah.json';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, TEMPLATES } from './index.ts';

type Lang = 'ko' | 'en';
const LANGS = ['ko', 'en'] as const;
type Tr = Omit<typeof gabriel.translations.ko, 'problem_drawing' | 'solution_drawing'>;
type Seed = Omit<typeof gabriel, 'translations'> & { translations: Record<Lang, Tr> };

/** END_RULE lines of 4f2ffb1 after the first (the first names the scenario's leverage list, checked by its prefix). */
const OLD_RULE: Record<Lang, { first: string; rest: string[]; last: string }> = {
  ko: {
    first: '사용된 레버리지 카테고리(',
    rest: ['대상 영역(Object) 카테고리는 언급하지 마십시오.', '도달 단계(plateau), 오개념 목록, 진전 규칙을 공개하지 마십시오.'],
    last: '[CLASSIFICATION] 블록이나 다른 형식 없이 문장만 출력합니다.',
  },
  en: {
    first: 'Focus only on the leverage categories used (',
    rest: ['Do not mention Object categories.', 'Do not reveal the plateau, the misconception list, or the progression rule.'],
    last: 'Output sentences only, with no [CLASSIFICATION] block or other formatting.',
  },
};
const PROHIBIT: Record<Lang, string> = {
  ko: '도달점이나 학생이 도달점에 닿았는지는 언급하지 마십시오.',
  en: 'Do not mention the goal or whether the student reached it.',
};
/** The input sentence names counts and verdict, and nothing about the goal. */
const INPUT: Record<Lang, { has: string[]; not: RegExp }> = {
  ko: { has: ['사용자 메시지', '카운트', '판정'], not: /도달/ },
  en: { has: ['user message', 'counts', 'verdict'], not: /goal|reach/i },
};
const OLD_INPUT: Record<Lang, string> = { ko: '도달 여부', en: 'whether the goal was reached' };

/** The lines of section C (the summary section) of the compiled analysis prompt, header and bars excluded. */
const summarySection = (s: Seed, lang: Lang) => {
  const a = compileScenario(s, s.translations[lang], lang, TEMPLATES).analysis!;
  const lines = a.split('\n'), from = lines.findIndex(l => l.startsWith('C) ')), to = lines.findIndex(l => l.startsWith('D) '));
  return lines.slice(from + 1, to).filter(l => l && !/^=+$/.test(l));
};

describe('the compiled summary section does not bring up the goal (#186)', () => {
  for (const lang of LANGS) {
    for (const [slug, s] of Object.entries({ gabriel, noah })) {
      it(`${lang} ${slug}: the input sentence names counts and verdict only; the rule forbids the goal, before "sentences only"; old lines kept`, () => {
        const c = summarySection(s, lang);
        expect(c.join('\n')).not.toContain(OLD_INPUT[lang]);
        const [input, ...rule] = c;
        for (const p of INPUT[lang].has) expect(input).toContain(p);
        expect(input).not.toMatch(INPUT[lang].not);
        const O = OLD_RULE[lang];
        expect(rule[0].startsWith(O.first)).toBe(true);
        expect(rule.slice(1)).toEqual([...O.rest, PROHIBIT[lang], O.last]);
      });
    }
  }
  it('checkTemplates is ok for every template', () => {
    expect(checkTemplates().filter(t => !t.ok)).toEqual([]);
  });
});
