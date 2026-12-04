// C-1: the two language editions of every template share {{KEY}} sets and A)–H) section letters (review c7). F-29~F-31: compileScenario.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { DRAWING_COLORS, DRAWING_LIMITS } from '@remath/shared';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, drawingPrompt, TEMPLATES } from './index.ts';

describe('C-1 checkTemplates', () => {
  it('passes for the shipped templates with 13 / 4 / 3 / 8 placeholders', () => {
    const r = checkTemplates();
    expect(r.map(c => [c.name, c.ok, c.placeholders.length])).toEqual([['master', true, 13], ['analysis', true, 4], ['mentor', true, 3], ['drawing', true, 8]]);
  });
  it('fails when only one edition changes a placeholder or a section', () => {
    const extraKey = { ...TEMPLATES, mentor: { ...TEMPLATES.mentor, en: TEMPLATES.mentor.en + '\n{{EXTRA}}' } };
    expect(checkTemplates(extraKey).map(c => c.ok)).toEqual([true, true, false, true]);
    const extraSection = { ...TEMPLATES, master: { ...TEMPLATES.master, ko: TEMPLATES.master.ko + '\nZ) 추가' + '\nA) 다시' } };
    expect(checkTemplates(extraSection).map(c => c.ok)).toEqual([false, true, true, true]);
  });
});

describe('compileScenario', () => {
  for (const lang of ['ko', 'en'] as const) {
    it(`fills every placeholder (${lang})`, () => {
      const out = compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES);
      for (const v of [out.student, out.analysis, out.mentor]) { expect(v).toBeTypeOf('string'); expect(v).not.toMatch(/\{\{/); }
      expect(out.student).toContain(`"${gabriel.translations[lang].problem}"`);
      expect(out.mentor).toContain(gabriel.translations[lang].t1);
    });
  }
  it('no classification → analysis null; empty field → language marker', () => {
    const out = compileScenario(hajun, { ...hajun.translations.en, chars: '' }, 'en', TEMPLATES);
    expect(out.analysis).toBeNull();
    expect(out.student).toContain('(CHARACTERISTICS not provided)');
  });
  it('uses the injected templates', () => {
    const t = { master: { ko: '{{STUDENT_NAME}}', en: '' }, analysis: { ko: 'A', en: '' }, mentor: { ko: 'M {{MENTOR_PREFIX}}', en: '' }, drawing: { ko: '', en: '' } };
    expect(compileScenario(gabriel, gabriel.translations.ko, 'ko', t)).toEqual({ student: '가브리엘', analysis: 'A', mentor: 'M (MENTOR_PREFIX 미입력)' });
  });
});

// #110: situation and student_solution are for teachers only; no prompt reads them.
describe('compileScenario ignores the public texts (#110)', () => {
  for (const [slug, s] of Object.entries({ gabriel, hajun, jiwoo, noah, seoyeon })) {
    for (const lang of ['ko', 'en'] as const) {
      it(`${slug} ${lang}: the same prompts with the seed texts, with markers and with both blank`, () => {
        const tr = s.translations[lang], none = { ...tr, situation: '', student_solution: '' };
        const marked = { ...tr, situation: 'SITUATION-MARKER', student_solution: 'SOLUTION-MARKER' };
        const blank = compileScenario(s, none, lang, TEMPLATES);
        expect(compileScenario(s, tr, lang, TEMPLATES)).toEqual(blank);
        expect(compileScenario(s, marked, lang, TEMPLATES)).toEqual(blank);
      });
    }
  }
});

describe('drawingPrompt (#117)', () => {
  const L = DRAWING_LIMITS;
  for (const lang of ['ko', 'en'] as const) {
    it(`fills every placeholder with the spec's colours and limits (${lang})`, () => {
      const out = drawingPrompt(lang, TEMPLATES);
      expect(out).not.toMatch(/\{\{|미입력|not provided/);
      for (const c of DRAWING_COLORS) expect(out).toContain(c);
      for (const n of [L.canvasMin, L.canvasMax, L.shapes, L.text, ...L.sw, ...L.size, ...L.mark]) expect(out).toContain(String(n));
    });
  }
  it('uses the injected templates', () => {
    expect(drawingPrompt('en', { ...TEMPLATES, drawing: { ko: '', en: '{{MAX_SHAPES}} / {{COLORS}}' } })).toBe(`200 / ${DRAWING_COLORS.join(', ')}`);
  });
});

// #118: the analysis bot also answers show_drawing (a request to see the drawing, not a question about it); the student's drawing is no longer
// "described, not shown"; the drawing bot may get the recent talk as [CONVERSATION] but still draws the description.
describe('drawing on request (#118)', () => {
  const cases = {
    ko: { request: '"그림으로 보여 줄래?"', question: '"그림은 어떻게 그렸어?"', old: '보여주지 않고' },
    en: { request: '"Can you show me your drawing?"', question: '"How did you draw your picture?"', old: 'described, not shown' },
  } as const;
  for (const lang of ['ko', 'en'] as const) {
    it(`T1 ${lang}: the compiled analysis prompt asks for show_drawing with a request example and a question-about-the-drawing example`, () => {
      const a = compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES).analysis!;
      expect(a).toContain('[CLASSIFICATION]\n{\n  "leverage": "<');
      expect(a).toMatch(/"object": "<[^>]+>",\n {2}"show_drawing": <true \| false>\n\}/);
      const rule = a.slice(a.indexOf('"show_drawing" '));
      expect(rule.split('\n').find(l => l.includes(cases[lang].request))).toMatch(/^- true/);
      expect(rule.split('\n').find(l => l.includes(cases[lang].question))).toMatch(/^- false/);
      expect(compileScenario(hajun, hajun.translations[lang], lang, TEMPLATES).analysis).toBeNull();
    });
    it(`T2 ${lang}: the student prompt no longer says the drawing is never shown`, () => {
      expect(TEMPLATES.master[lang]).not.toContain(cases[lang].old);
      expect(compileScenario(gabriel, gabriel.translations[lang], lang, TEMPLATES).student).toContain(gabriel.internal.drawing);
    });
    it(`T3 ${lang}: the drawing prompt explains [CONVERSATION]`, () => {
      expect(drawingPrompt(lang, TEMPLATES)).toContain('[CONVERSATION]');
    });
  }
});
