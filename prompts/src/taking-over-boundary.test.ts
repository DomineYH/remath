// #183: the compiled analysis prompt states where Taking Over ends (the triage Agent Brief's four boundaries), only when the scenario's
// leverage list has a row named exactly `Taking Over`. Everything else the compiler produces stays byte-identical to the base code:
// the sha256 values below were captured from prompts compiled by 69a9a97 (probe orders/T183-I1-probes/capture-base.ts), not from this code.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { declaresHelpRequest } from '@remath/shared/engine';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, TEMPLATES } from './index.ts';

type Lang = 'ko' | 'en';
const LANGS = ['ko', 'en'] as const;
const SEEDS = { gabriel, hajun, jiwoo, noah, seoyeon };
/** sha256 hex via Web Crypto (the prompts package has no Node types). */
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

const BASE = {
  'gabriel.ko': { student: '505a74fb9885dfb4ae9e7c8af8c1b177b8190649d57cfa9e3d361075e1f9e8f9', mentor: '42aea83f5bce44e74c04793854d7af487d01c417f05282dce46af8e20e1a4f17', analysis: 'b9acdac97c7e1e48ed790c797ee5ffceca8432093cf03697c7fe7f053b90ef42' },
  'gabriel.en': { student: '5eb6ff180a9f45a49abe1e658865d3c3f9460dae440f5ddecdd16f759d2522ac', mentor: '75a0d10e0d9f07a6a352388062cb10b5daa2fd2d17ca5fa41eb7f078fed10233', analysis: 'dbafdbde8eed8b4b31b90e18d13d2c8431f950c99df419d864d85a09449ca2b8' },
  'hajun.ko': { student: '511483df4bb0506635632ffb0dc4413660123b202be08167b2ced85cf3d17a74', mentor: '5b157aa89229bb22490465ce2dabfc28cb85630e835da8bed0f4e9dfb80e3f2f', analysis: null },
  'hajun.en': { student: 'b0bcd5c087fe1636f1cfb67d4ba92d05a9e76a36c60db843df6702e0f853a49e', mentor: '26dcc6c0cce8ee79f0c2732b59a66d1d5e7fb763f5e515e6e0e7fc120096b967', analysis: null },
  'jiwoo.ko': { student: 'c4fee3d024e5e7a07f299aa1938cf92ef9951caf3e78bccf00b33157c0e27717', mentor: '6bb62a572f30f6e7e450e318caf6bdd8e599172e3b369b9dd469376db19f1afe', analysis: 'b9acdac97c7e1e48ed790c797ee5ffceca8432093cf03697c7fe7f053b90ef42' },
  'jiwoo.en': { student: '9e528bfa2aa02859928c08c08e43730f41a28f904aac64b9bb8afe5b0186f25a', mentor: '32004a869aef4d05003ffb989a44c012664a06bbfeccc53840d20f43e3df111f', analysis: 'dbafdbde8eed8b4b31b90e18d13d2c8431f950c99df419d864d85a09449ca2b8' },
  'noah.ko': { student: 'baff425663457d067af85342fe9d986c07ed09eb5066f0a3202072d589fbf3bd', mentor: '4cbb7bad275c687553536ecfd8a3b3db033662e5cb075443e81d679c596e3cd2', analysis: 'ebae4a076c5522eb5e51a191d64ed457a36464950379743d553a8d356eecfe7b' },
  'noah.en': { student: 'b2960c61ffa66ee350c5b71c9ebb049a38f6b0e6e99d86fb9fc16a2a45662749', mentor: '4a7265550007b21a594ea9a0c36db2116816e2ba09c163ddbb1b52a93cd090a6', analysis: '62ac31ff53b400d09072a8e6ff0ff573eaa2aa1e6546797c3a9ad8e512a5602a' },
  'seoyeon.ko': { student: '75c559567905eab66ad4731fc519ca67bc7efa969811100054d2264e558df680', mentor: '9f53047ce98d93bd69e81e16b0c3c7fc91ab9c947083116d84ceef40909a93ea', analysis: 'b9acdac97c7e1e48ed790c797ee5ffceca8432093cf03697c7fe7f053b90ef42' },
  'seoyeon.en': { student: 'e612fa71d1f38a5f29b9c4e37805c5af0a97c837b61e5fa282e50d2667932845', mentor: 'a044cfca64c866161c6d5c606fa501a0e802a2b71b7b598110dd79d77b8462f3', analysis: 'dbafdbde8eed8b4b31b90e18d13d2c8431f950c99df419d864d85a09449ca2b8' },
} as Record<string, { student: string; mentor: string; analysis: string | null }>;
const BASE_NO_TAKING_OVER = { ko: 'e6773aedd6f2c4a8c2b568887b313dd993d1655d771c6898242c628c38ac21e0', en: '62cb5714693535f7fdfb6c26454dc0e5629e21cbaa63e4fe6e4c80c1cdf6e996' };
const BASE_LEVERAGE_ONLY = { ko: '842ce7ec076842934c6e2c2e75bd490421b066d395ca4ed4a4bb9deaa9fb789a', en: 'bb629207e97dc85b0271f282cca1ff44b6e20d15e590b8ff683a0fc9eb97870e' };

// The brief's four boundaries, one bullet each. Boundaries 1–3 take their phrases from the brief's "Desired behavior"; boundary 4 takes
// them from the brief plus the narrowing decided after the real-model check (work order T183-I2). The brief is in Korean and names only
// two English phrases, "What if you…?" and "Do you need help?"; every other English phrase in BOUNDARIES.en is a translation of its Korean.
const BOUNDARIES: Record<Lang, { has: string[]; not?: string }[]> = {
  ko: [
    { has: ['Taking Over', '답', '추론 단계', '절차', '형식적 방법', '통분', '식 쓰기', '알고리즘'] },
    { has: ['자르기', '세기', '비교하기', '이름 붙이기', '예측', '학생이 찾', '~해 보면 어떨까?', 'Eliciting', 'Extending'], not: 'Taking Over' },
    { has: ['힌트 줄까?', '수학 내용', 'Other', '힌트 내용'], not: 'Taking Over' },
    { has: ['질문 꼴이어도', '방법이나 추론 단계를 넣어 주거나', '결론을 이미 정해진 것처럼', 'Taking Over입니다', '"분모를 같게 통분해 볼까?"', '"3/4이 반 컵보다 크고 3/6은 딱 반 컵이니까 합치면 당연히 1컵보다 많지 않을까?"',
      '근거나 방법은 주지 않고', '두 양이 같은지, 어느 쪽이 더 큰지', '따져 보게 묻기만 하는 질문은 Taking Over가 아닙니다', 'Eliciting', 'Extending'], not: 'Taking Over' },
  ],
  en: [
    { has: ['Taking Over', 'answer', 'reasoning steps', 'procedure', 'formal method', 'common denominator', 'equation', 'algorithm'] },
    { has: ['cut', 'count', 'compare', 'name', 'predict', 'student to find', 'What if you', 'Eliciting', 'Extending'], not: 'Taking Over' },
    { has: ['"Do you need help?"', 'math content', 'Other', "hint's content"], not: 'Taking Over' },
    { has: ['puts in a method or reasoning steps', 'states the conclusion as already settled', 'is Taking Over even in question form', '"Shall we find a common denominator?"', '"3/4 is more than half a cup and 3/6 is exactly half a cup',
      'only asks the student to judge whether two amounts are equal or which is larger', 'without giving the reasoning or a method, is not Taking Over', 'Eliciting', 'Extending'], not: 'Taking Over' },
  ],
};
/** Repair 1 (T183-I2): the block must not quote the real-model check's own sentences (Noah turn 3 compares 2/3 and 4/6). */
const CAMPAIGN = ['2/3', '4/6'];
/** A boundary bullet says its leverage is not Taking Over, so "not" checks the phrase is negated, not absent. */
const NEGATION: Record<Lang, RegExp> = { ko: /Taking Over(가|이)? 아닙니다/, en: /not Taking Over/ };

type Seed = typeof gabriel;
const analysisOf = (s: Seed, lang: Lang) => compileScenario(s, s.translations[lang], lang, TEMPLATES).analysis;
/** The text the compiler puts between the end of the leverage list (the line with its last row's last example, taken from the seed
 *  data) and what follows the list (the Object header, or the section bar when there is no Object list). */
const split = (a: string, s: Seed) => {
  const lev = s.classification.leverage, last = lev[lev.length - 1].ex.split('\n').filter(Boolean).at(-1)!;
  const end = a.indexOf('\n', a.indexOf(`"${last}"`));
  const next = Math.min(...['\n\n대상 영역(Object)', '\n\nObject (choose', '\n\n====='].map(m => a.indexOf(m, end)).filter(i => i >= 0));
  return { added: a.slice(end, next), rest: a.slice(0, end) + a.slice(next) };
};

describe('Taking Over boundaries in the compiled analysis prompt (#183)', () => {
  for (const lang of LANGS) {
    for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon })) {
      it(`B1 ${lang} ${slug}: the four boundaries follow the leverage list, and nothing else in the analysis prompt changed`, async () => {
        const a = analysisOf(s, lang)!;
        const { added, rest } = split(a, s);
        expect(await sha(rest)).toBe(BASE[`${slug}.${lang}`].analysis);
        const bullets = added.split('\n').filter(l => l.startsWith('- '));
        expect(bullets).toHaveLength(4);
        BOUNDARIES[lang].forEach((b, n) => {
          for (const p of b.has) expect(bullets[n], `boundary ${n + 1}: ${p}`).toContain(p);
          if (b.not) expect(bullets[n], `boundary ${n + 1} negates Taking Over`).toMatch(NEGATION[lang]);
        });
        for (const q of CAMPAIGN) expect(added, `no campaign test sentence: ${q}`).not.toContain(q);
      });
    }
    it(`B2 ${lang}: leverage-only criteria (no Object list) still get the boundaries, before the section bar`, async () => {
      const s = { ...gabriel, classification: { ...gabriel.classification, object: [] } };
      const { added, rest } = split(analysisOf(s, lang)!, s);
      expect(await sha(rest)).toBe(BASE_LEVERAGE_ONLY[lang]);
      expect(added.split('\n').filter(l => l.startsWith('- '))).toHaveLength(4);
    });
    it(`B3 ${lang}: leverage without a row named exactly "Taking Over" gets no rule naming it; the prompt is the base prompt`, async () => {
      const s = { ...gabriel, classification: { ...gabriel.classification, leverage: gabriel.classification.leverage.filter(r => r.name !== 'Taking Over') } };
      const a = analysisOf(s, lang)!;
      expect(a).not.toContain('Taking Over');
      expect(await sha(a)).toBe(BASE_NO_TAKING_OVER[lang]);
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
    it(`B5 ${lang}: student and mentor prompts are byte-identical to the base compile for every seed`, async () => {
      for (const [slug, s] of Object.entries(SEEDS)) {
        const c = compileScenario(s, s.translations[lang], lang, TEMPLATES);
        expect(await sha(c.student), `${slug} student`).toBe(BASE[`${slug}.${lang}`].student);
        expect(await sha(c.mentor), `${slug} mentor`).toBe(BASE[`${slug}.${lang}`].mentor);
      }
    });
    it(`B6 ${lang}: fresh compiles still declare help_request, with the output block unchanged`, () => {
      for (const [slug, s] of Object.entries({ gabriel, jiwoo, noah, seoyeon })) {
        const a = analysisOf(s, lang)!;
        expect(declaresHelpRequest(a), slug).toBe(true);
        expect(a, slug).toMatch(/\n\[CLASSIFICATION\]\n\{\n {2}"leverage": "<Eliciting \| Extending \| Taking Over \| Other>",\n {2}"object": "<[^>]+>",\n {2}"show_drawing": <true \| false>,\n {2}"help_request": <true \| false>\n\}\n/);
      }
    });
  }
  it('B7 checkTemplates is ok for every template', () => {
    expect(checkTemplates().every(c => c.ok)).toBe(true);
  });
});
