// #204: section A of the drawing prompt tells the model what to draw on a turn (the request decides the scope), whose ideas may enter the
// picture, and that a preview (no [REQUEST]) still draws the whole description. Everything below section A, line 1 and the compiled
// student, analysis and mentor prompts are unchanged. The sha256 values were captured from 8746c16 (probe orders/T204-I1-probes/compiled-hash.ts).
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, drawingPrompt, TEMPLATES } from './index.ts';

const LANGS = ['ko', 'en'] as const;
const BAR = '========================================================\n';
/** sha256 hex via Web Crypto (the prompts package has no Node types). */
const sha = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');

const LINE_1 = {
  ko: '당신은 아이가 손으로 그린 그림의 글 묘사를 도형 스펙 하나로 바꿉니다. 도형 스펙은 프로그램이 그림으로 그리는 JSON 객체입니다. 묘사는 사용자 메시지의 [DRAWING] 뒤에 있습니다.',
  en: "You turn a written description of a child's hand drawing into one drawing spec: a JSON object that a program draws as a picture. The description is in the user message, after [DRAWING].",
};
/** From the bar above `B)` to the end of the file. */
const TAIL = { ko: 'a006665eb123c7882497d3c9ee8bdda02de019639f1bb6c9b23afc8e44c06674', en: '050757828b8dce21ce2a4900868d83a60612aebf23a89091be47e98b34af8851' };
const OLD = { ko: '그림은 여전히 [DRAWING] 묘사 그대로입니다', en: 'The picture is still exactly the [DRAWING] description' };

// Whole clauses, so a reversed wording fails.
const RULES: Record<(typeof LANGS)[number], [rule: string, clause: string][]> = {
  ko: [
    ['no request: the whole description', '사용자 메시지에 [REQUEST] 가 없으면 묘사 전체를 그립니다.'],
    ['[REQUEST]', '- [REQUEST]: 예비 교사가 방금 한 요청입니다.'],
    ['[SAID]', '- [SAID]: 그 요청에 아이가 방금 한 대답입니다.'],
    ['[CONVERSATION]', '- [CONVERSATION]: 그 앞의 최근 대화입니다. 한 줄에 한 발화이고, "학생:" 으로 시작하는 줄이 아이의 말입니다.'],
    ['[CORRECTED]', '- [CORRECTED]: 아이가 대화에서 이미 고쳐 생각하게 된 것을 아이의 말로 적은 줄들입니다. 없으면 아이의 생각은 묘사 그대로입니다.'],
    ['one part', '- 요청이 그림의 한 부분을 짚으면 그 부분만 그립니다.'],
    ['everything', '- 요청이 그림 전체나 아이가 한 것 모두를 분명히 보여 달라고 하면 묘사 전체를 그립니다.'],
    ['any other request', '- 그 밖의 요청이면 아이가 [SAID] 에서 보여 준다고 말한 것 하나만 그립니다. 아이가 버린 시도와 그것과 관계없는 부분은 그리지 않습니다.'],
    ['the request wins over [SAID]', '- 요청이 짚은 부분과 [SAID] 가 어긋나면 요청을 따릅니다.'],
    ['nothing invented', '- 요청한 것이 묘사에 없으면 새로 지어내지 않고, 묘사에 있는 것 가운데 가장 가까운 부분을 그립니다.'],
    ['the corrected idea shows, only as far as said', '- [CORRECTED] 의 줄이 4)에서 정한 부분에 관한 것이면, 그 부분을 아이의 지금 생각대로 그립니다. 실수를 고친 줄이면 고쳐 그리고, 조각을 더 나누거나 다른 양과 같다고 한 줄이면 그 나눈 선이나 그 이름이 그림에 보이게 합니다. 그 줄이 말하는 만큼만 그리고, 어느 줄도 말하지 않는 실수는 묘사대로 둡니다.'],
    ["the child's own idea", '- 아이가 [SAID] 나 "학생:" 줄에서 자기 생각으로 말한 것은 그릴 수 있습니다. 아이가 되묻기만 했거나, 확신 없이 물었거나, 모르겠다고 한 것은 아이의 생각이 아닙니다.'],
    ['teacher-only content', '예비 교사의 말에만 나오는 방법, 수, 고친 답은 그리지 않습니다. 아이가 아직 말하지 않은 바른 그림이나 정답도 그리지 않습니다.'],
    ['simple', '간단하게 그립니다. 4)에서 정한 것에 필요한 도형만 그리고, 표기는 짧게 씁니다.'],
  ],
  en: [
    ['no request: the whole description', 'If the user message has no [REQUEST], draw the whole description.'],
    ['[REQUEST]', '- [REQUEST]: the request the teacher has just made.'],
    ['[SAID]', '- [SAID]: what the child has just answered to that request.'],
    ['[CONVERSATION]', '- [CONVERSATION]: the recent talk before that, one utterance per line; the lines that start with "Student:" are the child\'s words.'],
    ['[CORRECTED]', "- [CORRECTED]: lines, in the child's words, for what the child has already changed their mind about during the conversation. If it is missing, the child still thinks what the description shows."],
    ['one part', '- If the request points at one part of the drawing, draw only that part.'],
    ['everything', '- If the request clearly asks for the whole drawing or for everything the child did, draw the whole description.'],
    ['any other request', '- For any other request, draw only the one thing the child says in [SAID] that they are showing. Leave out attempts the child gave up and parts that have nothing to do with it.'],
    ['the request wins over [SAID]', '- If the part the request points at and [SAID] disagree, follow the request.'],
    ['nothing invented', '- If the request asks for something the description does not have, do not invent it: draw the closest part that the description does have.'],
    ['the corrected idea shows, only as far as said', '- If a [CORRECTED] line is about the part that 4) selects, draw that part the way the child thinks now. If the line corrects a mistake, draw it corrected; if the line cuts pieces further or says the amount is the same as another one, make those cuts or that name visible in the picture. Go only as far as that line says. A mistake that no line speaks about stays as the description has it.'],
    ["the child's own idea", '- What the child states as their own idea in [SAID] or in a "Student:" line may be drawn. Something the child only asked back, asked without being sure, or said they do not understand is not the child\'s own idea.'],
    ['teacher-only content', "Never draw a method, a number or a corrected answer that appears only in the teacher's words. Never draw a correct picture or an answer that the child has not stated yet."],
    ['simple', 'Keep it simple: draw only the shapes needed for what 4) selects, and keep labels short.'],
  ],
};
/** The issue's live-check requests: none may be in the prompt, or the check would measure the example. */
const LIVE_CHECK_REQUESTS = ['3/4만 그려 줄래', '마지막 막대만 그려 줄래', 'Can you draw just Table A for me', '네가 이해하고 있는 것을 그려 줘', 'Can you draw what you understand', '그림 전체를 보여 줘', '2/4를 그림으로 보여 줄래', '네가 한 걸 그림으로 보여 줄래'];

describe('drawing prompt scope rules (#204)', () => {
  describe.each(LANGS)('%s', lang => {
    const t = TEMPLATES.drawing[lang], b = t.indexOf(`${BAR}B) `), sectionA = t.slice(t.indexOf('A) '), b);
    it.each(RULES[lang])('section A has the rule: %s', (_, clause) => { expect(sectionA).toContain(clause); });
    it('section A no longer says the picture is always the whole description, and quotes no live-check request', () => {
      expect(sectionA).not.toContain(OLD[lang]);
      for (const request of LIVE_CHECK_REQUESTS) expect(sectionA).not.toContain(request);
    });
    it('line 1 and everything from the bar above B) are byte-identical to before; every placeholder is filled', async () => {
      expect(b).toBeGreaterThan(0);
      expect(t.split('\n')[0]).toBe(LINE_1[lang]);
      expect(await sha(t.slice(b))).toBe(TAIL[lang]);
      expect(drawingPrompt(lang, TEMPLATES)).not.toContain('{{');
    });
    it.each(Object.entries({ gabriel, hajun, jiwoo, noah, seoyeon }))('the compiled prompts of %s do not depend on the drawing template (no republish)', (_, s) => {
      expect(compileScenario(s, s.translations[lang], lang, TEMPLATES)).toEqual(compileScenario(s, s.translations[lang], lang, { ...TEMPLATES, drawing: { ko: 'x', en: 'y' } }));
    });
  });
  it('checkTemplates: the drawing template is ok, with 8 placeholders and sections A to E', () => {
    const r = checkTemplates().find(c => c.name === 'drawing')!;
    expect([r.ok, r.placeholders.length, r.sections]).toEqual([true, 8, 'ABCDE']);
  });
});
