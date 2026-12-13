// #211: the brief drawings add two templates next to the in-chat drawing template. The compiled student, analysis and mentor prompts and the
// in-chat drawing prompt stay byte-identical, so no scenario needs a republish. The sha256 values were captured from c090af4.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { compileScenario, drawingPrompt, TEMPLATES } from './index.ts';

const LANGS = ['ko', 'en'] as const;
const SEEDS = { gabriel, hajun, jiwoo, noah, seoyeon };
/** sha256 hex via Web Crypto (the prompts package has no Node types). */
const sha = async (s: string | null) => s === null ? null
  : [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

/** [student, analysis, mentor]; null = no analysis prompt (no classification). */
const COMPILED: Record<string, (string | null)[]> = {
  'gabriel.ko': ['7307990d66d58e71ec07668e38323a87c307493fb1928eab08c1384ce092da93', '815469a7c2e36918ea43f33e367ef8b69712049bdc12993c04f64140bffc45ad', 'b190be18a3b72b1acae9de04c9450cb19d70e5239d42e8866c9b5936753ba69a'],
  'gabriel.en': ['84807de27eb0c7aae0d43502c64e851e0c986d9cba13878543836b0714e3d8c2', '5f0c6139a51901a7c721aee2b97303ebd5d251dc4b1a433d40e61e70a41e72f4', 'a47e008fa2d6e273b29753d08f67f351bbd2b712ba2e20939d7f2a495cb29e7b'],
  'hajun.ko': ['ead343e92e0f43c6b57c62b5fb5c5379982bad915e9a0cdaa56dbf7dce58bce8', null, 'ad2dd72f08c524b657e193f4ff0b1a4dfe327cb476b2dba13b552e9b7a80d605'],
  'hajun.en': ['40686c0db54f6d0ccb4686a2881059addbc29cc337f505ff884929e6410c7b3e', null, '99ffb26e868191914bfda9e59e085279655c7eb68081d1b1a0a6d1f583b80dd1'],
  'jiwoo.ko': ['037c86d118266268536d7c5eb496e446f0060ed07a7a75989b773f92b1a60cad', 'e82a215193f46599b78f70a78ab199bfeb025eca253855d5fbff0fd2da04d2b8', '0f4060131911b4b9b115c95367a1585f4e29d235b79c08d04478709fb71b0e57'],
  'jiwoo.en': ['cb78e7d164f1e35f90d93a4ce1aa6eb59f3ec3e6db01ef2d626fde5c7737209d', 'dbbd225d4499fbb9e7d26d37fbe2a830c4510e90e959214cd2fcfd9a77a1f043', 'f120d4b7d7ad40a7d416a536d0e13b7af2a109b101f93c5133dee76987665d41'],
  'noah.ko': ['e858ad2efac6ae25769b9db3a12acd3e6abc215aaa26e641dc6a718d77ef8722', '3466eab8d04495e1a8d3a91ab6c03214175d88269b9da24a99d066b66ddb7112', '2007700b20496e2f4f8c53151ecaded73c44b0094b0baa3e8560551fc179f0e3'],
  'noah.en': ['65178a6a0d6b32d7f4bf322baedbb0f913bfede5cd4673895d18ed7318113821', '154dd8d41252d16f4d7b91bec593312ee82d58644f83d6c3b5353bf66cf55603', '112ac1420636f6c2253bcadec0bf6a51fcf29e706620f538394af49be2b63a7e'],
  'seoyeon.ko': ['aebd7a5b9dea1229d5751cb6ba9c3fc3c3a7dcfc26ae40588778e653c9ee1e9f', '5ccd737bbc4c41eeecc0309a6ba4a86b5c97376374d09e0da971a7b80e710f37', '7b51bae34a8491c5e6baab97be63b44e394e420bb8412df19c1d658d3971696b'],
  'seoyeon.en': ['1fe7686adeddd20dd7df668a1f8271ed4d7ea62866e61d6051e622b35c90acf9', '320299acea094fa9881480b4198e0a2ad0b79567ad9f6dc6dec6f6eec3d69eaa', 'ed78e3e286e364656120d8a26ad45f2c1beb6e6d2eaebcac2c53457a178d6123'],
};
const DRAWING: Record<string, string> = {
  ko: '60f01f493b62bb3a8229ff485bf14cbb1c2d8e1f226e60940c58c83088292cbc',
  en: '5785a23a7c2a9479ecd6a23661e1653fa66cba3610d91d2ccbd389aa1740174b',
};
/** #229 took `Other` out of the summary rule's name list after these hashes were captured (pinned in 229.test.ts). The edit is undone before
 *  hashing, so the hashes still show that nothing else changed. Every seed's leverage list ends with Other. */
const EDIT_229 = { ko: [')에만 집중하여', ' | Other)에만 집중하여'], en: [') and write a 2 to 4 sentence summary', ' | Other) and write a 2 to 4 sentence summary'] } as const;
const before229 = (a: string | null, lang: 'ko' | 'en') => {
  if (a === null) return null;
  const [now, base] = EDIT_229[lang];
  expect(a.split(now)).toHaveLength(2);
  return a.replace(now, base);
};

describe('prompts that #211 must not change', () => {
  for (const [slug, s] of Object.entries(SEEDS)) for (const lang of LANGS) {
    it(`the compiled prompts of ${slug} ${lang} are the ones of c090af4`, async () => {
      const c = compileScenario(s, s.translations[lang], lang, TEMPLATES);
      expect(await Promise.all([c.student, before229(c.analysis, lang), c.mentor].map(sha))).toEqual(COMPILED[`${slug}.${lang}`]);
    });
  }
  it.each(LANGS)('neither depends on the brief templates (%s)', lang => {
    const other = { ...TEMPLATES, brief_problem: { ko: 'x', en: 'y' }, brief_solution: { ko: 'x', en: 'y' } };
    for (const s of Object.values(SEEDS)) expect(compileScenario(s, s.translations[lang], lang, other)).toEqual(compileScenario(s, s.translations[lang], lang, TEMPLATES));
    expect(drawingPrompt(lang, other)).toBe(drawingPrompt(lang, TEMPLATES));
  });
  it.each(LANGS)('the in-chat drawing prompt (%s) is the one of c090af4', async lang => {
    expect(await sha(drawingPrompt(lang, TEMPLATES))).toBe(DRAWING[lang]);
  });
});
