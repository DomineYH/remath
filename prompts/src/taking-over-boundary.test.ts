// #183: the compiled analysis prompt states where Taking Over ends (the triage Agent Brief's four boundaries), only when the scenario's
// leverage list has a row named exactly `Taking Over`. The rest of the analysis prompt stays byte-identical to the base code: the sha256
// values below were captured from analysis prompts compiled by 69a9a97 (probe orders/T183-I1-probes/capture-base.ts), not from this code.
// Student and mentor are compared with the same seed compiled without its Taking Over row (B5), so other PRs may change their templates.
// #166 reworded section B's input sentence and added a fifth boundary (restating what the student already said). The base values stay as
// they were: the sentence is put back before hashing (EDITS_166), and the block without its fifth bullet must hash to BLOCK_183.
// The student's solution (student_solution of the compiled edition) follows the fifth boundary under SOLUTION_HEADING, with the same condition.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { analysisTurnMessage, declaresHelpRequest, TURN_TARGET } from '@remath/shared/engine';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, TEMPLATES } from './index.ts';

type Lang = 'ko' | 'en';
const LANGS = ['ko', 'en'] as const;
const SEEDS = { gabriel, hajun, jiwoo, noah, seoyeon };
/** sha256 hex via Web Crypto (the prompts package has no Node types). */
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

/** sha256 of the analysis prompt compiled by 69a9a97. Only the analysis template feeds it; student and mentor are not pinned here (B5). */
const BASE = {
  'gabriel.ko': 'b9acdac97c7e1e48ed790c797ee5ffceca8432093cf03697c7fe7f053b90ef42',
  'gabriel.en': 'dbafdbde8eed8b4b31b90e18d13d2c8431f950c99df419d864d85a09449ca2b8',
  'hajun.ko': null,
  'hajun.en': null,
  'jiwoo.ko': 'b9acdac97c7e1e48ed790c797ee5ffceca8432093cf03697c7fe7f053b90ef42',
  'jiwoo.en': 'dbafdbde8eed8b4b31b90e18d13d2c8431f950c99df419d864d85a09449ca2b8',
  'noah.ko': 'ebae4a076c5522eb5e51a191d64ed457a36464950379743d553a8d356eecfe7b',
  'noah.en': '62ac31ff53b400d09072a8e6ff0ff573eaa2aa1e6546797c3a9ad8e512a5602a',
  'seoyeon.ko': 'b9acdac97c7e1e48ed790c797ee5ffceca8432093cf03697c7fe7f053b90ef42',
  'seoyeon.en': 'dbafdbde8eed8b4b31b90e18d13d2c8431f950c99df419d864d85a09449ca2b8',
} as Record<string, string | null>;
const BASE_NO_TAKING_OVER = { ko: 'e6773aedd6f2c4a8c2b568887b313dd993d1655d771c6898242c628c38ac21e0', en: '62cb5714693535f7fdfb6c26454dc0e5629e21cbaa63e4fe6e4c80c1cdf6e996' };
const BASE_LEVERAGE_ONLY = { ko: '842ce7ec076842934c6e2c2e75bd490421b066d395ca4ed4a4bb9deaa9fb789a', en: 'bb629207e97dc85b0271f282cca1ff44b6e20d15e590b8ff683a0fc9eb97870e' };
/** sha256 of the boundary block (`split().added`: its header and the four #183 bullets) as compiled by 422ef89, captured before #166 touched the prompts. */
const BLOCK_183: Record<Lang, string> = { ko: '251d25051c8496f0d57035ea582d3e50d68ed431f3a8ee0b1d247eb31a67b4c9', en: '800f2482bef051aca69b9be919fad6cb48fd1540720306c0f3a3a0838bc8a2c9' };
/** #186 changed the summary section after these hashes were captured (pinned in 186.test.ts). Its two edits are undone before hashing,
 *  so the hashes still show that #183 changed nothing else. */
const EDITS_186: Record<Lang, [now: string, base: string][]> = {
  ko: [['레버리지별 카운트와 판정이 들어 있습니다.', '레버리지별 카운트, 판정, 도달 여부가 들어 있습니다.'], ['\n도달점이나 학생이 도달점에 닿았는지는 언급하지 마십시오.', '']],
  en: [['the per-leverage counts and the verdict, both computed by the server.', 'the per-leverage counts, the verdict, and whether the goal was reached, all computed by the server.'], ['\nDo not mention the goal or whether the student reached it.', '']],
};
/** #166 changed section B's input sentence (line 11 of each analysis template); undone the same way, so the hashes also show that #166
 *  changed nothing else outside the boundary block. */
const EDITS_166: Record<Lang, [now: string, base: string][]> = {
  ko: [['사용자 메시지에는 최근 대화가 시간 순서대로, 한 줄에 한 발화씩("학생: …" 또는 "예비교사: …") 들어 있습니다. 분류할 것은 [TARGET] 줄 바로 아래에 있는 마지막 예비 교사 발화 하나뿐입니다. 그 위의 줄들은 이 발화가 무엇을 가리키는지, 학생이 앞서 무엇을 말했는지 알기 위한 맥락이며 분류하지 않습니다. 아래의 두 참/거짓 값도 이 발화 하나만 보고 정합니다.',
    '사용자 메시지에는 직전 학생 대사와 분류할 예비 교사 발화가 들어 있습니다. 예비 교사 발화만 분류합니다.']],
  en: [['The user message contains the recent conversation in order, one utterance per line ("Student: …" or "Teacher: …"). Classify only the last teacher utterance, the one directly below the [TARGET] line. The lines above it are context that shows what this utterance refers to and what the student has already said; they are not classified. The two true/false values below are also decided from this utterance alone.',
    "The user message contains the previous student line and the pre-service teacher's utterance to classify. Classify only the teacher's utterance."]],
};
/** #229 took `Other` out of the summary rule's name list (pinned in 229.test.ts); undone the same way. Every list compiled here ends with Other. */
const EDITS_229: Record<Lang, [now: string, base: string][]> = {
  ko: [[')에만 집중하여', ' | Other)에만 집중하여']],
  en: [[') and write a 2 to 4 sentence summary', ' | Other) and write a 2 to 4 sentence summary']],
};
const beforeEdits = (a: string, lang: Lang) => [...EDITS_229[lang], ...EDITS_186[lang], ...EDITS_166[lang]].reduce((t, [now, base]) => { expect(t).toContain(now); return t.replace(now, base); }, a);

// The brief's four boundaries, one bullet each. Boundaries 1–3 take their phrases from the brief's "Desired behavior"; boundary 4 takes
// them from the brief plus the narrowing decided after the real-model check (work order T183-I2); boundary 2's last sentence is the
// precedence rule decided after PR review R1-01 (T183-I3). Bullet 1 and that sentence are pinned as whole clauses, so a reversed
// wording ("is never when", "is not Taking Over") fails (R1-02). The brief is in Korean and names only
// two English phrases, "What if you…?" and "Do you need help?"; every other English phrase in BOUNDARIES.en is a translation of its Korean.
// Boundary 5 (#166) is pinned by the accepted wording: the clauses that decide each side, and its example.
const BOUNDARIES: Record<Lang, { has: string[]; not?: string }[]> = {
  ko: [
    { has: ['Taking Over는 예비 교사 발화가 답, 추론 단계, 따라 할 절차를 직접 말하거나 형식적 방법(통분, 식 쓰기, 알고리즘)을 요구할 때입니다.'] },
    { has: ['자르기', '세기', '비교하기', '이름 붙이기', '예측', '학생이 찾', '~해 보면 어떨까?', 'Eliciting', 'Extending',
      '한 번의 탐색 동작(조각 하나를 반으로 자르기, 세어 보기 등)을 권하는 것은 풀이 길을 학생에게 남깁니다.',
      '반면 교사가 풀이 절차, 형식적 방법(통분 등), 추론 단계를 정해 주면, 학생이 자기 그림 위에서 하거나 마지막 답을 스스로 구하게 해도 Taking Over입니다.'], not: 'Taking Over' },
    { has: ['힌트 줄까?', '수학 내용', 'Other', '힌트 내용'], not: 'Taking Over' },
    { has: ['질문 꼴이어도', '방법이나 추론 단계를 넣어 주거나', '결론을 이미 정해진 것처럼', 'Taking Over입니다', '"분모를 같게 통분해 볼까?"', '"3/4이 반 컵보다 크고 3/6은 딱 반 컵이니까 합치면 당연히 1컵보다 많지 않을까?"',
      '근거나 방법은 주지 않고', '두 양이 같은지, 어느 쪽이 더 큰지', '따져 보게 묻기만 하는 질문은 Taking Over가 아닙니다', 'Eliciting', 'Extending'], not: 'Taking Over' },
    { has: ['학생이 이 대화에서 이미 한 말이나 대화 전에 풀이에 적어 둔 내용을, 새 내용을 보태지 않고 되말하거나 요약해서 확인하는 발화는 Taking Over가 아닙니다.',
      '학생이 그 말을 직전 대사가 아니라 더 앞의 대사에서 했어도, "~라는 거지?"처럼 예/아니오로 답하는 꼴이어도 같습니다.',
      '학생 자신의 추론, 답, 결론을 되말하는 것은 교사가 그것을 말해 주거나 정해 주는 것이 아닙니다.', 'Eliciting으로 분류합니다.',
      '반면 되말하면서 학생이 말하지도 풀이에 적지도 않은 수, 추론, 방법을 보태면 Taking Over입니다.', '"색종이를 반으로 접고 또 반으로 접었더니 네 칸이 됐어요"',
      '"그러니까 반으로 두 번 접어서 네 칸이 됐다는 거지?"는 Taking Over가 아니지만', '"그러니까 한 번 더 접으면 여덟 칸이 된다는 뜻이지?"는 Taking Over입니다.'], not: 'Taking Over' },
  ],
  en: [
    { has: ["Taking Over is when the teacher's utterance states the answer, the reasoning steps or a procedure to follow, or demands a formal method (finding a common denominator, writing an equation, an algorithm)."] },
    { has: ['cut', 'count', 'compare', 'name', 'predict', 'student to find', 'What if you', 'Eliciting', 'Extending',
      'Suggesting a single exploratory move (such as cutting one piece in half or counting) leaves the solution path to the student.',
      'But if the teacher lays out a solution procedure, a formal method (such as a common denominator) or the reasoning steps, it is Taking Over even when the student carries it out on their own drawing or finds the final answer.'], not: 'Taking Over' },
    { has: ['"Do you need help?"', 'math content', 'Other', "hint's content"], not: 'Taking Over' },
    { has: ['puts in a method or reasoning steps', 'states the conclusion as already settled', 'is Taking Over even in question form', '"Shall we find a common denominator?"', '"3/4 is more than half a cup and 3/6 is exactly half a cup',
      'only asks the student to judge whether two amounts are equal or which is larger', 'without giving the reasoning or a method, is not Taking Over', 'Eliciting', 'Extending'], not: 'Taking Over' },
    { has: ['An utterance that restates or summarizes something the student has already said in this conversation or wrote in their solution before it, without adding anything new, to check it, is not Taking Over.',
      'This holds even when the student said it in an earlier line rather than the previous one, and even in yes/no form ("So you mean …?").',
      "Restating the student's own reasoning, answer or conclusion is not the teacher stating it or settling it.", 'Classify it as Eliciting',
      'But if the restatement adds a number, an inference or a method the student has neither said nor written, it is Taking Over.', '"I folded the paper in half and then in half again, and got four parts"',
      '"So you folded it in half twice and got four parts?" is not Taking Over', '"So one more fold would make eight parts, right?" is Taking Over.'], not: 'Taking Over' },
  ],
};
/** Repair 1 (T183-I2): the block must not quote the real-model check's own sentences (Noah turn 3 compares 2/3 and 4/6). The rest are from the
 *  #166 check sentences. */
const CAMPAIGN = ['2/3', '4/6', '6/10', '10칸', '100칸', '65칸', '0.65', '8조각', 'Table A', 'Table B', '빨간 네모', '영점'];
/** A boundary bullet says its leverage is not Taking Over, so "not" checks the phrase is negated, not absent. */
const NEGATION: Record<Lang, RegExp> = { ko: /Taking Over(가|이)? 아닙니다/, en: /not Taking Over/ };

/** The line above the student's solution, as the work order T166-I3 decided it. */
const SOLUTION_HEADING: Record<Lang, string> = {
  ko: '학생의 풀이(학생이 대화 전에 적어 둔 것으로, 예비 교사 화면에도 보입니다. 틀릴 수 있으며 분류 대상이 아닙니다. 발화가 학생의 생각을 되말하는지 볼 때만 참고합니다):',
  en: "The student's solution (written by the student before the conversation and also shown to the teacher; it may be wrong and is not classified; use it only to see whether an utterance restates the student's own thinking):",
};

type Tr = Omit<typeof gabriel.translations.ko, 'problem_drawing' | 'solution_drawing'>;
type Seed = Omit<typeof gabriel, 'translations'> & { translations: Record<Lang, Tr> };
const analysisOf = (s: Seed, lang: Lang) => compileScenario(s, s.translations[lang], lang, TEMPLATES).analysis;
/** The text the compiler puts between the end of the leverage list (the line with its last row's last example, taken from the seed
 *  data) and what follows the list (the Object header, or the section bar when there is no Object list). */
const split = (a: string, s: Seed) => {
  const lev = s.classification.leverage, last = lev[lev.length - 1].ex.split('\n').filter(Boolean).at(-1)!;
  const end = a.indexOf('\n', a.indexOf(`"${last}"`));
  const next = Math.min(...['\n\n대상 영역(Object)', '\n\nObject (choose', '\n\n====='].map(m => a.indexOf(m, end)).filter(i => i >= 0));
  return { added: a.slice(end, next), rest: a.slice(0, end) + a.slice(next) };
};
/** `split().added` cut where the solution block starts; solution is '' when there is no block. */
const cut = (added: string, lang: Lang) => {
  const at = added.indexOf(`\n\n${SOLUTION_HEADING[lang]}`);
  return at < 0 ? { boundaries: added, solution: '' } : { boundaries: added.slice(0, at), solution: added.slice(at) };
};
const withSolution = (s: Seed, lang: Lang, student_solution: string): Seed => ({ ...s, translations: { ...s.translations, [lang]: { ...s.translations[lang], student_solution } } });
const withoutLastLine = (block: string) => block.slice(0, block.lastIndexOf('\n'));

describe('Taking Over boundaries in the compiled analysis prompt (#183, #166)', () => {
  for (const lang of LANGS) {
    for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon })) {
      it(`B1 ${lang} ${slug}: the five boundaries follow the leverage list, and nothing else in the analysis prompt changed`, async () => {
        const a = analysisOf(s, lang)!;
        const { added, rest } = split(a, s);
        expect(await sha(beforeEdits(rest, lang))).toBe(BASE[`${slug}.${lang}`]);
        const { boundaries, solution } = cut(added, lang);
        expect(solution).toBe(`\n\n${SOLUTION_HEADING[lang]}\n${s.translations[lang].student_solution}`);
        expect(await sha(withoutLastLine(boundaries))).toBe(BLOCK_183[lang]);
        const bullets = boundaries.split('\n').filter(l => l.startsWith('- '));
        expect(bullets).toHaveLength(5);
        expect(bullets[4].match(/"[^"]*"/g), 'boundary 5 quotes the same four strings in ko and en').toHaveLength(4);
        BOUNDARIES[lang].forEach((b, n) => {
          for (const p of b.has) expect(bullets[n], `boundary ${n + 1}: ${p}`).toContain(p);
          if (b.not) expect(bullets[n], `boundary ${n + 1} negates Taking Over`).toMatch(NEGATION[lang]);
        });
        for (const q of CAMPAIGN) expect(boundaries, `no campaign test sentence: ${q}`).not.toContain(q);
      });
    }
    it(`B2 ${lang}: leverage-only criteria (no Object list) still get the boundaries, before the section bar`, async () => {
      const s = { ...gabriel, classification: { ...gabriel.classification, object: [] } };
      const { added, rest } = split(analysisOf(s, lang)!, s);
      expect(await sha(beforeEdits(rest, lang))).toBe(BASE_LEVERAGE_ONLY[lang]);
      const { boundaries, solution } = cut(added, lang);
      expect(solution).toBe(`\n\n${SOLUTION_HEADING[lang]}\n${s.translations[lang].student_solution}`);
      expect(await sha(withoutLastLine(boundaries))).toBe(BLOCK_183[lang]);
      expect(boundaries.split('\n').filter(l => l.startsWith('- '))).toHaveLength(5);
    });
    it(`B3 ${lang}: leverage without a row named exactly "Taking Over" gets no rule naming it; the prompt is the base prompt`, async () => {
      const s = { ...gabriel, classification: { ...gabriel.classification, leverage: gabriel.classification.leverage.filter(r => r.name !== 'Taking Over') } };
      const a = analysisOf(s, lang)!;
      expect(a).not.toContain('Taking Over');
      expect(a).not.toContain(s.translations[lang].student_solution);
      expect(await sha(beforeEdits(a, lang))).toBe(BASE_NO_TAKING_OVER[lang]);
    });
    it(`B3b ${lang}: a row whose name only resembles "Taking Over" (other case, trailing space, a Korean name) gets no boundary block`, () => {
      for (const name of ['Taking over', 'Taking Over ', '주도권 빼앗기']) {
        const leverage = gabriel.classification.leverage.map(r => r.name === 'Taking Over' ? { ...r, name } : r);
        const s = { ...gabriel, classification: { ...gabriel.classification, leverage } };
        const a = analysisOf(s, lang)!;
        expect(split(a, s).added, name).toBe('');
        expect(a, name).not.toMatch(/Taking Over (경계|boundaries):/);
      }
    });
    it(`B4 ${lang}: no criteria, still no analysis prompt`, () => {
      expect(analysisOf(hajun, lang)).toBeNull();
    });
    it(`B5 ${lang}: the boundary touches only the analysis prompt — student and mentor equal the compile without the Taking Over row`, () => {
      for (const [slug, s] of Object.entries(SEEDS)) {
        const without = { ...s, classification: { ...s.classification, leverage: s.classification.leverage.filter(r => r.name !== 'Taking Over') } };
        const c = compileScenario(s, s.translations[lang], lang, TEMPLATES), w = compileScenario(without, s.translations[lang], lang, TEMPLATES);
        expect(c.student, `${slug} student`).toBe(w.student);
        expect(c.mentor, `${slug} mentor`).toBe(w.mentor);
      }
    });
    it(`B6 ${lang}: fresh compiles still declare help_request, with the output block unchanged`, () => {
      for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon })) {
        const a = analysisOf(s, lang)!;
        expect(declaresHelpRequest(a), slug).toBe(true);
        expect(a, slug).toMatch(/\n\[CLASSIFICATION\]\n\{\n {2}"leverage": "<Eliciting \| Extending \| Taking Over \| Other>",\n {2}"object": "<[^>]+>",\n {2}"show_drawing": <true \| false>,\n {2}"help_request": <true \| false>\n\}\n/);
      }
    });
    it(`B8 ${lang}: section B names the marker and the speaker labels that the analysis turn message really uses (#166)`, () => {
      const a = analysisOf(gabriel, lang)!;
      const sectionB = a.slice(a.indexOf('\nB) '), a.indexOf('\n[CLASSIFICATION]\n'));
      const lines = analysisTurnMessage(lang, [{ speaker: 'student', text: 'x' }], 'y')[0].content.split('\n');
      expect(sectionB).toContain(TURN_TARGET);
      for (const l of [lines[1], lines.at(-1)!]) expect(sectionB).toContain(`"${l.slice(0, -1)}…"`);
      expect(sectionB).not.toMatch(/직전 학생 대사|previous student line/);
    });
    it(`B9 ${lang}: the solution is trimmed; a blank one leaves the five boundaries with no heading, blank tail or missing-field text (#166)`, () => {
      const at = (solution: string) => { const s = withSolution(gabriel, lang, solution), a = analysisOf(s, lang)!; return { a, ...cut(split(a, s).added, lang) }; };
      const written = at(' \n반으로 잘랐어요\n답: 2 \n');
      expect(written.solution).toBe(`\n\n${SOLUTION_HEADING[lang]}\n반으로 잘랐어요\n답: 2`);
      for (const blank of ['', ' \n\t ']) {
        const { a, boundaries, solution } = at(blank);
        expect(solution).toBe('');
        expect(boundaries).toBe(written.boundaries);
        expect(a).not.toMatch(/미입력|not provided/);
      }
    });
  }
  it('B7 checkTemplates is ok for every template', () => {
    expect(checkTemplates().every(c => c.ok)).toBe(true);
  });
});
