// #229: the summary rule (END_RULE) of the compiled analysis prompt no longer names the category `Other`, so the rule and the summary input
// (reportInput) state the same list. Turn classification still has it. BEFORE is the summary section of 387b137 as literal text.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { reportInput } from '@remath/shared/engine';
import { describe, expect, it } from 'vitest';
import { compileScenario, TEMPLATES } from './index.ts';

type Lang = 'ko' | 'en';
const LANGS = ['ko', 'en'] as const;
type Row = { name: string; desc: string; ex: string };
type Tr = Omit<typeof gabriel.translations.ko, 'problem_drawing' | 'solution_drawing'>;
type Seed = Omit<typeof gabriel, 'translations'> & { translations: Record<Lang, Tr> };

const BEFORE: Record<Lang, string> = {
  ko: `사용자 메시지에는 서버가 계산한 레버리지별 카운트와 판정이 들어 있습니다.
사용된 레버리지 카테고리(Eliciting | Extending | Taking Over | Other)에만 집중하여 예비 교사를 위한 요약과 피드백을 2~4문장으로 씁니다. 4문장을 넘기지 마십시오. 카테고리마다 한 문장씩 나열하지 말고 가장 중요한 점을 묶어 씁니다.
대상 영역(Object) 카테고리는 언급하지 마십시오.
도달 단계(plateau), 오개념 목록, 진전 규칙을 공개하지 마십시오.
도달점이나 학생이 도달점에 닿았는지는 언급하지 마십시오.
[CLASSIFICATION] 블록이나 다른 형식 없이 문장만 출력합니다.`,
  en: `The user message contains the per-leverage counts and the verdict, both computed by the server.
Focus only on the leverage categories used (Eliciting | Extending | Taking Over | Other) and write a 2 to 4 sentence summary with feedback for the pre-service teacher. Never exceed 4 sentences. Do not give each category its own sentence; group the most important points.
Do not mention Object categories.
Do not reveal the plateau, the misconception list, or the progression rule.
Do not mention the goal or whether the student reached it.
Output sentences only, with no [CLASSIFICATION] block or other formatting.`,
};

const BAR = '='.repeat(56);
/** One section as raw text: from under the bar below its header to the blank line above the next section's bar. */
const section = (a: string, letter: 'A' | 'B' | 'C') => {
  const head = a.indexOf(`\n${BAR}\n${letter}) `), from = a.indexOf(`\n${BAR}\n`, head + 1) + BAR.length + 2;
  return a.slice(from, a.indexOf(`\n\n${BAR}\n`, from));
};
const analysisOf = (s: Seed, lang: Lang, leverage: Row[] = s.classification.leverage) =>
  compileScenario({ ...s, classification: { ...s.classification, leverage } }, s.translations[lang], lang, TEMPLATES).analysis!;
/** The name list in the summary rule: the text in the first parentheses of the rule's first line. */
const ruleList = (a: string) => /\(([^)]*)\)/.exec(section(a, 'C').split('\n')[1])?.[1];

describe('the compiled summary rule leaves out the category Other (#229)', () => {
  for (const lang of LANGS) {
    for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon })) {
      it(`P1 ${lang} ${slug}: the summary section is the one of 387b137 without " | Other"`, () => {
        expect(BEFORE[lang].split(' | Other)')).toHaveLength(2);
        expect(section(analysisOf(s, lang), 'C')).toBe(BEFORE[lang].replace(' | Other)', ')'));
      });
      it(`P1 ${lang} ${slug}: the summary section does not contain "Other"`, () => {
        expect(section(analysisOf(s, lang), 'C')).not.toContain('Other');
      });
      it(`P1 ${lang} ${slug}: the classification lists and the output rule still have Other`, () => {
        const a = analysisOf(s, lang);
        const lists = section(a, 'A').split(lang === 'ko' ? '\n대상 영역(Object)' : '\nObject (choose');
        expect(lists).toHaveLength(2);
        for (const l of lists) expect(l).toMatch(/^- Other:/m);
        const output = section(a, 'B').split('\n');
        expect(output).toContain('  "leverage": "<Eliciting | Extending | Taking Over | Other>",');
        expect(output.find(l => l.startsWith('  "object": '))).toMatch(/\| Other>",$/);
      });
    }
    it(`P2 ${lang}: the list in the rule is the list in the summary input, for standard and custom criteria`, () => {
      const custom = ['Probing', 'Other', 'Telling'].map(name => ({ name, desc: `${name} desc`, ex: '' }));
      for (const [leverage, list] of [[gabriel.classification.leverage, 'Eliciting | Extending | Taking Over'], [custom, 'Probing | Telling']] as const) {
        expect(ruleList(analysisOf(gabriel, lang, [...leverage]))).toBe(list);
        expect(reportInput(leverage.map(r => r.name), {}).names.join(' | ')).toBe(list);
      }
    });
    it(`P3 ${lang}: criteria with and without the Other row compile to the same summary section`, () => {
      const without = gabriel.classification.leverage.filter(r => r.name !== 'Other');
      expect(without).toHaveLength(3);
      expect(section(analysisOf(gabriel, lang), 'C')).toBe(section(analysisOf(gabriel, lang, without), 'C'));
    });
  }
});
