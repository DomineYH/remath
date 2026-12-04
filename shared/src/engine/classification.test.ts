// #118 C1–C4: the analysis reply's show_drawing flag. Read only as boolean true; it never changes the classification or causes a retry.
// The MOCK analysis bot sets it only when the teacher asks to see the drawing, not for a question about the drawing.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { describe, expect, it } from 'vitest';
import { mockText, parseClassification, parseShowDrawing, renderClassification, type Criteria, type Lang } from './index.ts';

const criteria: Criteria = gabriel.classification;
const block = (extra: string) => `[CLASSIFICATION]\n{\n  "leverage": "Eliciting",\n  "object": "Diagram"${extra}\n}`;

describe('C1 parseShowDrawing', () => {
  it('is true only for boolean true inside the block', () => {
    expect(parseShowDrawing(block(',\n  "show_drawing": true'))).toBe(true);
    for (const extra of ['', ',\n  "show_drawing": false', ',\n  "show_drawing": "true"', ',\n  "show_drawing": 1', ',\n  "show_drawing": null']) expect(parseShowDrawing(block(extra)), extra).toBe(false);
  });
  it('is false for broken JSON or a reply without the block', () => {
    expect(parseShowDrawing('[CLASSIFICATION]\n{ "leverage": "Eliciting", "show_drawing": true')).toBe(false);
    expect(parseShowDrawing('{ "leverage": "Eliciting", "show_drawing": true }')).toBe(false);
  });
});

describe('C2 parseClassification ignores show_drawing', () => {
  it('gives the same classification whatever the flag holds', () => {
    for (const extra of ['', ',\n  "show_drawing": true', ',\n  "show_drawing": "yes"', ',\n  "show_drawing": null'])
      expect(parseClassification(block(extra), criteria), extra).toEqual({ leverage: 'Eliciting', object: 'Diagram' });
  });
});

describe('C3 renderClassification', () => {
  it('without the flag is the block as before', () => {
    expect(renderClassification({ leverage: 'Eliciting', object: 'Diagram' })).toBe(block(''));
    expect(renderClassification({ leverage: 'Eliciting', object: null })).toBe('[CLASSIFICATION]\n{\n  "leverage": "Eliciting"\n}');
  });
  it('with the flag renders it last and round-trips through both parsers', () => {
    for (const flag of [true, false]) {
      const out = renderClassification({ leverage: 'Eliciting', object: 'Diagram' }, flag);
      expect(out).toBe(block(`,\n  "show_drawing": ${flag}`));
      expect(parseClassification(out, criteria)).toEqual({ leverage: 'Eliciting', object: 'Diagram' });
      expect(parseShowDrawing(out)).toBe(flag);
    }
  });
});

describe('C4 MOCK analysis: show_drawing only on a request to see the drawing', () => {
  const flag = (teacherText: string, lang: Lang) => parseShowDrawing(mockText({ system: '', messages: [], model: 'mock',
    context: { role: 'analysis', purpose: 'turn', lang, teacherText, criteria, name: gabriel.translations[lang].name } }));
  const requests = { ko: ['그림으로 보여 줄래?', '네가 그린 그림 좀 보여 줘', '그림 그려 줄래?'], en: ['Can you show me your drawing?', 'Can I see your picture?', 'Could you draw it for me?'] };
  const others = { ko: ['그림은 어떻게 그렸어?', '그림을 어떻게 그렸어?', '왜 원을 네 조각으로 나눴어?', '어떻게 풀었는지 말해 줄래?', '통분하면 돼.'],
    en: ['How did you draw your picture?', 'Why did you cut the circle into four pieces?', 'What is the shaded part in your picture?', 'Can you tell me how you solved it?'] };
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: requests → true`, () => { for (const t of requests[lang]) expect(flag(t, lang), t).toBe(true); });
    it(`${lang}: questions about the drawing and other turns → false`, () => { for (const t of others[lang]) expect(flag(t, lang), t).toBe(false); });
  }
});
