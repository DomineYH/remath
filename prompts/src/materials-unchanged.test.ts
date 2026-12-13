// #213 (box 9): brief materials are for the teacher's eyes. The compiled student, analysis and mentor prompts are the same with and without them.
// brief-unchanged.test.ts pins the same prompts, and the drawing prompt, to their earlier bytes.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { ScenarioInput, type BriefMaterial } from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { compileScenario, TEMPLATES } from './index.ts';

const MARK = 'MATERIAL-MARKER';
const FIVE: BriefMaterial[] = [
  { kind: 'image', section: 'situation', url: `https://example.org/${MARK}-1.png`, text: `${MARK} picture 1` },
  { kind: 'image', section: 'problem', url: `https://example.org/${MARK}-2.png`, text: `${MARK} picture 2` },
  { kind: 'image_file', section: 'solution', file: '0b8f6a52-3c1d-4e7f-9a2b-5d6c7e8f9012.png', text: `${MARK} picture 3` },
  { kind: 'video', section: 'problem', url: 'https://youtu.be/dQw4w9WgXcQ', text: `${MARK} video` },
  { kind: 'video', section: 'solution', url: `https://example.org/${MARK}.mp4`, text: '' },
];

describe('prompts do not depend on brief materials', () => {
  for (const [slug, json] of Object.entries({ gabriel, hajun, jiwoo, noah, seoyeon })) it.each(['ko', 'en'] as const)(`${slug} %s`, lang => {
    const plain = ScenarioInput.parse(json), { ko, en } = plain.translations;
    const attached = ScenarioInput.parse({ ...json, translations: { ko: { ...ko, brief_materials: FIVE }, en: { ...en, brief_materials: FIVE } } });
    expect(attached.translations[lang].brief_materials).toEqual(FIVE);
    const compiled = compileScenario(attached, attached.translations[lang], lang, TEMPLATES);
    expect(compiled).toEqual(compileScenario(plain, plain.translations[lang], lang, TEMPLATES));
    expect(JSON.stringify(compiled)).not.toMatch(/MATERIAL-MARKER|0b8f6a52/);
  });
});
