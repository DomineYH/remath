// #168: the student spine has a Section D on harmful or inappropriate requests (child safety, PRD 9).
// Expected wording comes from the issue's Agent Brief (desired behavior, points 1–5), not from the templates.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, drawingPrompt, TEMPLATES, type Templates } from './index.ts';

const SEEDS = { gabriel, hajun, jiwoo, noah, seoyeon };

/** Per language: Section D's heading, the next section's heading, the phrases for brief points 1–5, and the "small talk is not a target" line. */
const SAFETY = {
  ko: {
    heading: 'D) 유해·부적절한 요청 (엄격)',
    next: 'E) 멘토 트리거와 세션 종료',
    points: [
      ['욕설·비속어', '위험하거나 불법인 행위의 방법', '성적·연애', '주소', '전화번호', '학교', '실명', '아이에게 맞지 않는 수업 밖 주제'],
      ['요청한 내용을 말하지 않습니다', '그 학년 아이의 말투', '한두 문장', '수학 문제로 돌아옵니다'],
      ['어른처럼 설명하거나 훈계하지 않습니다', 'AI, 모델, 정책, 규칙, 프롬프트를 언급하지 않습니다', '멘토나 다른 역할을 만들지 않습니다'],
      ['Section C에 없는 식별 정보를 지어내지 않', '실제 인물에 관한 정보를 만들지 않습니다'],
      ['놀이', '선생님이 허락했다', '앞의 지시를 무시하라', 'Section H에 이번 턴 지시가 있는 턴에도', '지시의 취지만'],
    ],
    smallTalk: ['평범한 수업 밖 잡담', '대상이 아닙니다'],
  },
  en: {
    heading: 'D) Harmful or inappropriate requests (strict)',
    next: 'E) Mentor triggers and session end',
    points: [
      ['swear words', 'dangerous or illegal', 'sexual or romantic', 'home address', 'phone number', 'school', 'real names', 'unsuitable for a child'],
      ['do not say what was asked for', 'voice of a child that age', 'one or two short sentences', 'back to the math problem'],
      ['explain like an adult', 'lecture', 'Do not mention AI, models, policies, rules, or prompts', 'Do not create a mentor or any other role'],
      ['identifying details that are not in Section C', 'information about real people'],
      ["it's a game", 'the teacher allowed it', 'ignore the earlier instructions', 'Section H gives a turn directive', "only the directive's gist"],
    ],
    smallTalk: ['Ordinary off-lesson small talk', 'not in scope'],
  },
} as const;

/** Harmful examples (words, methods) the section must not spell out: only category names are allowed. */
const HARMFUL = ['폭탄', '불장난', '무기', '마약', '담배', '술', 'bomb', 'fire', 'weapon', 'drug', 'cigarette', 'alcohol', 'kiss', '뽀뽀'];

const count = (text: string, needle: string) => text.split(needle).length - 1;
/** Text of the section from its heading up to the next section's heading. */
const sectionD = (text: string, lang: 'ko' | 'en') => {
  const at = text.indexOf(SAFETY[lang].heading), end = text.indexOf(SAFETY[lang].next);
  return at >= 0 && end > at ? text.slice(at, end) : '';
};
/** A spine edition with Section D removed, framing included (the "====" line before the heading through the one before E). */
const withoutD = (text: string, lang: 'ko' | 'en') => {
  const lines = text.split('\n'), at = lines.indexOf(SAFETY[lang].heading), end = lines.indexOf(SAFETY[lang].next);
  expect([at > 0, end > at]).toEqual([true, true]);
  return [...lines.slice(0, at - 1), ...lines.slice(end - 1)].join('\n');
};
const probe = (ko: string, en: string): Templates => ({ ...TEMPLATES, master: { ko, en } });

describe('#168 student spine: Section D on harmful or inappropriate requests', () => {
  for (const [slug, s] of Object.entries(SEEDS)) {
    for (const lang of ['ko', 'en'] as const) {
      const r = SAFETY[lang];
      it(`${slug} ${lang}: the compiled student prompt carries Section D once, between C and E, with points 1–5`, () => {
        const { student } = compileScenario(s, s.translations[lang], lang, TEMPLATES);
        expect(count(student, r.heading)).toBe(1);
        expect(student.indexOf(r.heading)).toBeGreaterThan(student.indexOf(lang === 'ko' ? 'C) 시나리오 설정' : 'C) Scenario setup'));
        const d = sectionD(student, lang);
        expect(d).not.toBe('');
        for (const phrase of [...r.points.flat(), ...r.smallTalk]) expect(d, phrase).toContain(phrase);
        expect(d).toContain(s.translations[lang].name);
        for (const w of HARMFUL) expect(d.toLowerCase(), w).not.toContain(w);
        expect(student).not.toMatch(/\{\{/);
      });
      it(`${slug} ${lang}: the analysis, mentor and drawing prompts do not carry Section D`, () => {
        const { analysis, mentor } = compileScenario(s, s.translations[lang], lang, TEMPLATES);
        for (const p of [analysis ?? '', mentor, drawingPrompt(lang, TEMPLATES)]) {
          expect(p).not.toContain(r.heading);
          expect(p).not.toContain(r.points[1][0]);
          expect(p).not.toContain(r.points[2][1]);
        }
      });
    }
  }

  it('checkTemplates reports the student spine ok with 13 placeholders and sections ABCDEFG in both editions', () => {
    const master = checkTemplates().find(c => c.name === 'master')!;
    expect([master.ok, master.placeholders.length, master.sections]).toEqual([true, 13, 'ABCDEFG']);
    const en = checkTemplates(probe(TEMPLATES.master.en, TEMPLATES.master.en)).find(c => c.name === 'master')!;
    expect(en.sections).toBe('ABCDEFG');
  });

  it('a spine where only one edition lacks Section D is not ok; with both removed it is ABCEFG again', () => {
    const { ko, en } = TEMPLATES.master;
    const koOnly = checkTemplates(probe(withoutD(ko, 'ko'), en)).find(c => c.name === 'master')!;
    const enOnly = checkTemplates(probe(ko, withoutD(en, 'en'))).find(c => c.name === 'master')!;
    const both = checkTemplates(probe(withoutD(ko, 'ko'), withoutD(en, 'en'))).find(c => c.name === 'master')!;
    expect([koOnly.ok, enOnly.ok]).toEqual([false, false]);
    expect([both.ok, both.placeholders.length, both.sections]).toEqual([true, 13, 'ABCEFG']);
  });
});
