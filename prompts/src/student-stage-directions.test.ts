// #187: the student spine's Section A says to output only what the student says aloud — no stage directions
// (action, expression, gesture, tone, inner thoughts; in parentheses, brackets, asterisks or unmarked, anywhere in the line).
// Expected wording comes from the issue's Agent Brief (points 1–4), not from the templates.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, drawingPrompt, TEMPLATES } from './index.ts';

const SEEDS = { gabriel, hajun, jiwoo, noah, seoyeon };

/**
 * Per language: the phrase that names the rule (found exactly once), and brief points 1–4 as whole phrases with their
 * verb and negation, so a rule that permits stage directions, routes hesitation into gestures, or forbids math
 * parentheses cannot pass (review R1-1). `name` is the student's name in that edition.
 */
const RULE = {
  ko: {
    marker: '지문',
    points: (name: string) => [
      [`${name}이(가) 소리 내어 말하는 내용만 출력합니다.`],
      ['행동, 표정, 몸짓, 말투, 속마음을 묘사하는 지문은 쓰지 않습니다.', '괄호, 대괄호, 별표로 감싼 것이든 표시 없이 서술한 것이든, 발화의 어느 위치에서든 마찬가지입니다.'],
      ['망설임이나 감정은 말로 드러냅니다(예: "음…").'],
      ['그림은 지금처럼 말로 설명하고,', '수식에 필요한 괄호는 써도 됩니다.'],
    ],
    header: { a: 'A) 전체 출력 규칙', b: 'B) 시작 흐름' },
  },
  en: {
    marker: 'stage direction',
    points: (name: string) => [
      [`Output only what ${name} says aloud.`],
      ['Do not write stage directions describing actions, facial expressions, gestures, tone of voice, or inner thoughts,', 'whether wrapped in parentheses, brackets, or asterisks or narrated without any marker, and wherever they would appear in the line.'],
      ['Show hesitation or feelings in words (e.g., "Um…").'],
      ['Keep describing drawings in words', 'parentheses needed in math expressions are allowed.'],
    ],
    header: { a: 'A) Global output rules', b: 'B) Opening flow' },
  },
} as const;

/** The stage directions observed in #187 (and #182); none of their wording may appear in the rule itself. */
const OBSERVED = ['갸우뚱', '웃으며', '연필을 들고', '가리키며', '생각하다가', 'smil', 'nod', 'tilt'];

const count = (text: string, needle: string) => text.split(needle).length - 1;
const lineWith = (text: string, needle: string) => text.split('\n').find(l => l.includes(needle)) ?? '';

describe('#187 student spine: no stage directions', () => {
  for (const [slug, s] of Object.entries(SEEDS)) {
    for (const lang of ['ko', 'en'] as const) {
      const r = RULE[lang];
      it(`${slug} ${lang}: the compiled student prompt states the rule once, inside Section A`, () => {
        const { student } = compileScenario(s, s.translations[lang], lang, TEMPLATES);
        expect(count(student, r.marker)).toBe(1);
        const a = student.indexOf(r.header.a), b = student.indexOf(r.header.b), at = student.indexOf(r.marker);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(at).toBeGreaterThan(a);
        expect(at).toBeLessThan(b);
        const rule = lineWith(student, r.marker);
        for (const phrase of r.points(s.translations[lang].name).flat()) expect(rule, phrase).toContain(phrase);
        for (const w of OBSERVED) expect(rule.toLowerCase(), w).not.toContain(w.toLowerCase());
        expect(student).not.toMatch(/\{\{/);
      });
      it(`${slug} ${lang}: the analysis, mentor and drawing prompts do not carry the rule`, () => {
        const { analysis, mentor } = compileScenario(s, s.translations[lang], lang, TEMPLATES);
        for (const p of [analysis ?? '', mentor, drawingPrompt(lang, TEMPLATES)]) {
          expect(p).not.toContain(r.marker);
          expect(p).not.toContain(lang === 'ko' ? '소리 내어 말하는 내용만' : 'says aloud');
        }
      });
    }
  }

  it('checkTemplates still reports the student spine ok with 13 placeholders and sections ABCDEFG', () => {
    const master = checkTemplates().find(c => c.name === 'master')!;
    expect([master.ok, master.placeholders.length, master.sections]).toEqual([true, 13, 'ABCDEFG']);
  });
});
