// #67: 샘플 시나리오 greet(seq 1 학생 발화)는 맞인사·자기소개만 담는다. 첫 답(오답)·결론·근거는 elicit에만 있다.
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import presets from '@remath/seed/emoji-presets.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { ScenarioInput } from './api/schemas.ts';
import { BRIEF_KINDS, briefSpec, briefStale } from './brief.ts';
import { autoChecks } from './review.ts';
import { usableKw } from './engine/engine.ts';

type Lang = 'ko' | 'en';
/** forbidden: greet에 나오면 안 되는 답·결론·근거(브리프 패턴). answer: elicit 어딘가에 남아 있어야 하는 첫 답(오답) — greet에도 나오면 안 된다. */
interface Spec { forbidden: RegExp; answer: Record<Lang, RegExp> }
const SAMPLES: [string, unknown, Spec][] = [
  ['gabriel', gabriel, { forbidden: /5\/8|받아요|each (friend )?gets/, answer: { ko: /2\/4하고 1\/8/, en: /2\/4 and 1\/8/ } }],
  ['hajun', hajun, { forbidden: /더 많이 먹|ate more|8이 4보다|8 is bigger/, answer: { ko: /동생이 더 많이 먹었/, en: /he ate more/ } }],
  ['jiwoo', jiwoo, { forbidden: /6\/10|1컵보다|less than 1 cup/, answer: { ko: /1컵보다 적어요/, en: /less than 1 cup/ } }],
  ['noah', noah, { forbidden: /더 많이 받|gets more|B 식탁이|Table B/, answer: { ko: /B가 4개 받으니까 더 많/, en: /B gets more/ } }],
  ['seoyeon', seoyeon, { forbidden: /더 길|longer|65가 7보다|65 is bigger/, answer: { ko: /0\.65가 길어요/, en: /0\.65 is longer/ } }],
];

describe('sample scenarios: greet has no first answer (#67)', () => {
  for (const [slug, json, spec] of SAMPLES) {
    const s = ScenarioInput.parse(json);
    for (const lang of ['ko', 'en'] as const) {
      const t = s.translations[lang];
      it(`${slug} ${lang}: greet is non-empty and names the student`, () => {
        expect(t.greet.trim()).not.toBe('');
        expect(t.name).not.toBe('');
        expect(t.greet).toContain(t.name);
      });
      it(`${slug} ${lang}: greet carries no answer, conclusion or reasoning`, () => {
        expect(t.greet).not.toMatch(spec.forbidden);
        expect(t.greet).not.toMatch(spec.answer[lang]);
      });
      it(`${slug} ${lang}: the first (wrong) answer is still in elicit`, () => {
        expect(t.elicit.some(line => spec.answer[lang].test(line))).toBe(true);
      });
      it(`${slug} ${lang}: every correction keyword is usable (#159)`, () => {
        expect(t.misconceptions.map(m => m.kw).filter(kw => !usableKw(kw))).toEqual([]);
      });
      it(`${slug} ${lang}: review auto checks c1–c8 publishable`, () => {
        expect(autoChecks({ ...s, lang }, true).publishable).toBe(true);
      });
    }
  }
});

// #110: the public texts teachers see. student_solution keeps the student's steps and stated answer from baseline, never the observer's
// diagnosis, the goal or the progression rule; situation sets the scene without restating the problem or the belief.
const DIAGNOSIS = /잘못된|오개념|믿음|믿는|못함|모름|도달점|misconception|believes|fails to|goal/i;
const lines = (s: string) => s.split('\n').map(x => x.trim().replace(/^-\s*/, '')).filter(Boolean);

describe('sample scenarios: public texts (#110)', () => {
  for (const [slug, json] of SAMPLES) {
    const s = ScenarioInput.parse(json);
    const internalLines = [...lines(s.internal.goal), ...lines(s.internal.prog), ...lines(s.internal.never), ...lines(s.internal.reasoning), ...s.internal.misconceptions.map(m => m.text)];
    for (const lang of ['ko', 'en'] as const) {
      const t = s.translations[lang];
      it(`${slug} ${lang}: situation and student_solution are written`, () => {
        expect(t.situation.trim()).not.toBe('');
        expect(t.student_solution.trim()).not.toBe('');
      });
      it(`${slug} ${lang}: student_solution has no diagnosis, goal, progression or other internal line`, () => {
        expect(t.student_solution).not.toMatch(DIAGNOSIS);
        for (const l of internalLines) expect(t.student_solution, l).not.toContain(l);
      });
      it(`${slug} ${lang}: situation has no diagnosis and does not repeat the problem`, () => {
        expect(t.situation).not.toMatch(DIAGNOSIS);
        expect(t.situation).not.toContain(t.problem);
      });
    }
  }
});

// #131: the samples and the wizard presets use human faces only. Deployed DBs keep their stored emojis; only the seed files change.
describe('sample scenarios and presets: human-face emojis (#131)', () => {
  const STUDENT: Record<string, string> = { jiwoo: '👧', gabriel: '🧑', noah: '👱‍♂️', hajun: '👦', seoyeon: '👩‍🦱' };
  for (const [slug, json] of SAMPLES) {
    it(`${slug}: student ${STUDENT[slug]}, mentor 👩‍💼`, () => {
      const s = ScenarioInput.parse(json);
      expect(s.student_prefix).toBe(STUDENT[slug]);
      expect(s.mentor_prefix).toBe('👩‍💼');
    });
  }
  it('the student presets are exactly the five faces, the mentor preset is 👩‍💼 only, each named in ko and en', () => {
    expect(presets.student.map(p => p.emoji)).toEqual(['👧', '👦', '🧑', '👱‍♂️', '👩‍🦱']);
    expect(presets.mentor.map(p => p.emoji)).toEqual(['👩‍💼']);
    for (const p of [...presets.student, ...presets.mentor]) {
      expect(p.ko.trim()).not.toBe('');
      expect(p.en.trim()).not.toBe('');
    }
  });
});

// #164: the mentor gives the trigger-2 frames as they are, 1–3 frames and 1–3 sentences in all, so every frame is one sentence. A sentence
// ends at . ! ? … followed by a space and more text; numbers such as 0.7 or 3/4 do not end one.
describe('sample scenarios: trigger-2 question frames are one sentence each (#164)', () => {
  const sentences = (line: string) => line.split(/(?<=[.!?…])\s+(?=\S)/).length;
  for (const [slug, json] of SAMPLES) {
    const s = ScenarioInput.parse(json);
    for (const lang of ['ko', 'en'] as const) {
      const frames = s.translations[lang].t2.split('\n');
      it(`${slug} ${lang}: t2 has 3 frame lines`, () => {
        expect(frames.map(f => f.trim()).filter(Boolean)).toHaveLength(3);
        expect(frames).toHaveLength(3);
      });
      frames.forEach((f, i) => it(`${slug} ${lang}: t2 frame ${i + 1} is one sentence`, () => {
        expect(sentences(f.trim()), f).toBe(1);
      }));
    }
  }
});

// #214: each edition carries its two brief pictures, made from that edition's own texts. The teacher sees the problem picture before the
// talk, so no label states the student's first answer or the answer reached at the end. `forbidden` above is about the greeting: it also
// bars words of the problem itself, such as "Table B", so the pictures have their own patterns.
describe('sample scenarios: brief pictures (#214)', () => {
  const ANSWERS: Record<string, RegExp> = {
    gabriel: /2\/4|1\/8|5\/8/, hajun: /더 많|ate more/, jiwoo: /1컵보다|(more|less) than (1|one) cup|6\/10/i, noah: /더 많|gets more|똑같|the same|2\/3|4\/6/, seoyeon: /길어|longer|0\.70/,
  };
  const ANNOUNCES = /답|answer|[<>=]/i;   // an answer or a comparison, in any sample
  for (const [slug, json, spec] of SAMPLES) {
    const s = ScenarioInput.parse(json);
    for (const lang of ['ko', 'en'] as const) {
      const t = s.translations[lang];
      it.each(BRIEF_KINDS)(`${slug} ${lang}: the %s picture is there and was made from the current texts`, kind => {
        expect(briefSpec(t[`${kind}_drawing`])).not.toBeNull();
        expect(briefStale(kind, t[`${kind}_drawing`], t)).toBe(false);
      });
      it(`${slug} ${lang}: no label of the problem picture states an answer`, () => {
        for (const said of [t.elicit.find(line => spec.answer[lang].test(line)), t.aha]) expect(said).toMatch(ANSWERS[slug]);
        const labels = briefSpec(t.problem_drawing)!.shapes.flatMap(x => x.kind === 'text' ? [x.text] : []);
        expect(labels).not.toEqual([]);
        expect(labels.filter(l => ANSWERS[slug].test(l) || ANNOUNCES.test(l))).toEqual([]);
      });
    }
  }
});
