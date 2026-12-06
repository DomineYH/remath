/// <reference types="node" />   // 템플릿 예시를 디스크에서 읽는다(shared tsc 에는 node 타입이 없다)
// #118 C1–C4: the analysis reply's show_drawing flag. Read only as boolean true; it never changes the classification or causes a retry.
// The MOCK analysis bot sets it only when the teacher asks to see the drawing, not for a question about the drawing.
import { readFileSync } from 'node:fs';
import gabriel from '@remath/seed/scenarios/gabriel.json';
import { describe, expect, it } from 'vitest';
import { mockText, parseClassification, parseHelpRequest, parseShowDrawing, renderClassification, type Criteria, type Lang } from './index.ts';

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
  // The quoted true/false examples of prompts/templates/analysis.{lang}.md, so the mock cannot drift from the prompt.
  const examples = (lang: Lang, value: boolean) => [...readFileSync(new URL(`../../../prompts/templates/analysis.${lang}.md`, import.meta.url), 'utf8')
    .match(new RegExp(`^- ${value}[^:]*:(.*)$`, 'm'))![1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  // R1-F3: 부정, 요청이 아닌 see, 요청 뒤에 이어지는 질문.
  // R2-F3: 요청은 어느 절에 있어도 된다(앞뒤에 다른 절), 받는 사람(me) 없는 show, 바로 부정하는 "보여주지 마".
  // #122: 지시어(this/that)나 수식어 한 단어가 붙은 그림 명사, 쉼표 없이 and 로 이어진 요청에 걸리는 부정. 쉼표나 then 뒤의 요청은 따로 본다.
  // #122 R1: then 뒤에서는 앞의 부정이 풀린다. "show me that" 뒤의 절(that your diagram …)은 그림 요청이 아니다.
  // #122 R2–R3: 수식어는 정해 둔 한 단어(quick, first …)뿐이라 that each/everyone/students drawing … 은 요청이 아니다. 대시(--)는 문장부호로 본다.
  // #122 R4: 그림 명사는 하이픈으로 이어진 단어의 앞부분이 아니어야 한다(diagram-free 는 그림이 아니다).
  // #122 R5: 요청어(show, see)는 하이픈으로 이어진 단어의 뒷부분이 아니어야 한다(slide-show 는 요청이 아니다). draw 는 그대로(re-draw it).
  const requests = { ko: [...examples('ko', true), '그림 그려 줄래?', '먼저 네가 쓴 분수를 읽어 줘. 그리고 그림으로 보여 줄래?', '그림 그리고 보여 줘.'],
    en: [...examples('en', true), 'Please show me your picture, then tell me why you drew it.', 'Can you show your drawing?', 'Then can you show me your drawing?',
      'First explain, then show me your drawing.', 'First tell me how you drew it, then show me your drawing.', 'Show me your picture, and tell me why you drew it.',
      'Could I see that drawing?', 'Can you show me a quick sketch?', 'Can I see this picture?', 'Show me your first drawing.',
      'Don’t explain, and then show me your drawing.', 'Explain it and show me your drawing.',
      "Don't erase it then show me your picture and don't explain it.", "Don't erase it then tell me what you did and show me your drawing.",
      'Show me that first diagram.', "Don't erase it then--show me your picture.", 'Can you show me your drawing--the one you made first?',
      'Can you show me a quick diagram?', 'Can I see this drawing--the one you made first?',
      'Please show that diagram.', 'Review this--show that diagram next.', 'Can you re-draw it?'] };
  const others = { ko: [...examples('ko', false), '그림을 어떻게 그렸어?', '어떻게 풀었는지 말해 줄래?', '통분하면 돼.', '그림 보여주지 않아도 돼.', '그림 보여주지 마.'],
    en: [...examples('en', false), 'Can you tell me how you solved it?', 'Do you see your picture?', 'Don’t show me the picture.',
      "Don't go ahead and show me the picture", 'Don’t go ahead and show me the picture', 'Don’t explain and show me the picture.',
      'Show me that your diagram matches the fraction by writing an equation.', 'Show me that the diagram is to scale by comparing the side lengths.',
      'Show me your very first drawing.', 'Show me that each diagram represents the same fraction.', 'Show me that every sketch uses the same scale.',
      'Show me that another diagram gives the same answer.', 'Can you show me a step-by-step diagram-free solution?',
      'Show me that everyone drawing on the same grid gets the same answer.', 'Show me that students drawing a number line get the same answer.',
      "Don't--show me your drawing yet.", 'Can you show me a quick diagram-free solution?', 'Could I see that diagram-free solution?',
      'Can you show me a diagram-free solution?', 'Could you summarize the slide-show that diagram came from?',
      'Can you tell me whether the slide-show your first drawing came from has captions?'] };
  it('reads three true and three false examples per template', () => { for (const lang of ['ko', 'en'] as const) expect([examples(lang, true).length, examples(lang, false).length]).toEqual([3, 3]); });
  for (const lang of ['ko', 'en'] as const) {
    it(`${lang}: requests → true`, () => { for (const t of requests[lang]) expect(flag(t, lang), t).toBe(true); });
    it(`${lang}: questions about the drawing and other turns → false`, () => { for (const t of others[lang]) expect(flag(t, lang), t).toBe(false); });
  }
});

// #156: help_request (the teacher asks the mentor) is read with show_drawing's rule: boolean true only, never a reason to retry.
describe('C5 parseHelpRequest', () => {
  it('is true only for boolean true inside the block', () => {
    expect(parseHelpRequest(block(',\n  "help_request": true'))).toBe(true);
    expect(parseHelpRequest(block(',\n  "show_drawing": false,\n  "help_request": true'))).toBe(true);
    for (const extra of ['', ',\n  "help_request": false', ',\n  "help_request": "true"', ',\n  "help_request": 1', ',\n  "help_request": null', ',\n  "show_drawing": true'])
      expect(parseHelpRequest(block(extra)), extra).toBe(false);
  });
  it('is false for broken JSON or a reply without the block', () => {
    expect(parseHelpRequest('[CLASSIFICATION]\n{ "leverage": "Eliciting", "help_request": true')).toBe(false);
    expect(parseHelpRequest('{ "leverage": "Eliciting", "help_request": true }')).toBe(false);
  });
  it('does not change the classification or the show_drawing flag', () => {
    const out = block(',\n  "show_drawing": false,\n  "help_request": true');
    expect(parseClassification(out, criteria)).toEqual({ leverage: 'Eliciting', object: 'Diagram' });
    expect(parseShowDrawing(out)).toBe(false);
  });
});
