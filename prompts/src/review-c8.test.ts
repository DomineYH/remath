// #202: review check c8 warns exactly when the compiled analysis prompt has the Taking Over boundaries but no student's solution block.
// The review (shared) and the compiler (prompts) each look at the category name and the solution; this matrix fails if they ever disagree.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { autoChecks, ScenarioInput } from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { compileScenario, TEMPLATES } from './index.ts';

const BASE = ScenarioInput.parse(gabriel);
type Input = typeof BASE;
type Lang = Input['lang'];
const LANGS = ['ko', 'en'] as const;
const RULE_HEADER: Record<Lang, string> = { ko: 'Taking Over 경계:', en: 'Taking Over boundaries:' };
const SOLUTION_HEADING: Record<Lang, string> = {
  ko: '학생의 풀이(학생이 대화 전에 적어 둔 것으로, 예비 교사 화면에도 보입니다. 틀릴 수 있으며 분류 대상이 아닙니다. 발화가 학생의 생각을 되말하는지 볼 때만 참고합니다):',
  en: "The student's solution (written by the student before the conversation and also shown to the teacher; it may be wrong and is not classified; use it only to see whether an utterance restates the student's own thinking):",
};

const { leverage, object } = BASE.classification;
const renamed = (name: string): Input['classification'] => ({ leverage: leverage.map(r => r.name === 'Taking Over' ? { ...r, name } : r), object });
const others = leverage.filter(r => r.name !== 'Taking Over');
const CLASSIFICATIONS: [string, Input['classification']][] = [
  ['Taking Over', BASE.classification],
  ...['taking over', 'Taking over', ' Taking Over', 'Taking Over ', '주도권 빼앗기'].map((name): [string, Input['classification']] => [JSON.stringify(name), renamed(name)]),
  ['no Taking Over row', { leverage: others, object }],
  ['no leverage', { leverage: [], object }],
  ['Taking Over in the object list only', { leverage: others, object: [...object, leverage.find(r => r.name === 'Taking Over')!] }],
];
const SOLUTIONS = ['', ' ', ' \n\t ', '　', '풀이\n답: 2', '  x  '];

const cells = LANGS.flatMap(lang => CLASSIFICATIONS.flatMap(([name, classification]) => SOLUTIONS.map(solution => {
  const input: Input = { ...BASE, lang, classification, translations: { ...BASE.translations, [lang]: { ...BASE.translations[lang], student_solution: solution } } };
  const { analysis } = compileScenario(input, input.translations[lang], lang, TEMPLATES);
  return { lang, name, solution, analysis, c8: autoChecks(input, true).auto.find(c => c.id === 'c8')?.status };
})));

describe('c8 and the compiled analysis prompt agree (#202)', () => {
  for (const { lang, name, solution, analysis, c8 } of cells) {
    it(`${lang} · ${name} · solution ${JSON.stringify(solution)}`, () => {
      const boundariesOnly = analysis !== null && analysis.includes(RULE_HEADER[lang]) && !analysis.includes(SOLUTION_HEADING[lang]);
      expect(boundariesOnly).toBe(name === 'Taking Over' && solution.trim() === '');
      expect(c8).toBe(boundariesOnly ? 'info' : 'pass');
    });
  }
  it('the matrix has both sides: 8 of 108 cells warn, and a written solution does put the heading in the prompt', () => {
    expect(cells).toHaveLength(108);
    expect(cells.filter(c => c.c8 === 'info')).toHaveLength(8);
    for (const lang of LANGS) expect(cells.find(c => c.lang === lang && c.name === 'Taking Over' && c.solution === '  x  ')!.analysis).toContain(SOLUTION_HEADING[lang]);
  });
});
