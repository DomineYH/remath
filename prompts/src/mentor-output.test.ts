// #184 + #185: the mentor output rules. Expected lines are the wording of the Agent Briefs of issues #184 and #185, not the template's.
// #184 adds output rule 5) (start with the words for the user; no trigger number/name, no rule terms, no announcement).
// #185 makes the trigger-2 line say: pick 1–3 frames, exactly as written, one per line, nothing that is not a frame.
// Repair 1 (T184-I2, real-model check on c892735): Korean trigger-2 turns still opened with a sentence narrating the instruction, so the
// Section C intro now says to output only the result and never say which trigger or guidance is followed, and the trigger-2 line says every
// line from the first to the last is a frame (no preamble, no blank lines).
import gabriel from '@remath/seed/scenarios/gabriel.json';
import hajun from '@remath/seed/scenarios/hajun.json';
import jiwoo from '@remath/seed/scenarios/jiwoo.json';
import noah from '@remath/seed/scenarios/noah.json';
import seoyeon from '@remath/seed/scenarios/seoyeon.json';
import { describe, expect, it } from 'vitest';
import { checkTemplates, compileScenario, TEMPLATES } from './index.ts';

const RULE5 = {
  ko: '5) 출력은 첫 글자부터 예비교사에게 건네는 말입니다. 트리거 번호·이름, 이 프롬프트의 규칙이나 용어("질문 프레임", "코칭 지침" 등), 지금부터 무엇을 하겠다는 예고를 쓰지 않습니다.',
  en: '5) Your output starts with the words you say to the user. Never mention a trigger number or name, these rules or their terms (such as "question frames" or "coaching guidance"), and never announce what you are about to do.',
};
const TRIGGER2 = {
  ko: '- 트리거 2: 질문 프레임 중 문맥에 맞는 1~3개를 골라, 적힌 그대로 한 줄에 하나씩 출력합니다. 첫 줄부터 마지막 줄까지 모든 줄이 프레임입니다. 머리말, 안내 문장, 따옴표, 글머리표, 풀어 쓴 설명, 빈 줄을 붙이지 않습니다.',
  en: '- Trigger 2: pick the 1 to 3 question frames that fit the context and output them exactly as written, one per line. Every line, from the first to the last, is a frame: no preamble, lead-in sentence, quotation marks, bullets, commentary or blank lines.',
};
// Section C intro: the sentence on main 69a9a97 unchanged, then the repair-1 sentence.
const C_INTRO = {
  ko: '사용자 메시지에는 발생한 트리거의 이름과 직전 대화(최대 3왕복)가 들어 있습니다. 그 트리거의 지침만 따르십시오. 지침을 따른 결과만 출력하고, 어떤 트리거나 지침을 따르는지는 말하지 않습니다.',
  en: "The user message contains the name of the trigger that fired and the most recent conversation (up to 3 exchanges). Follow only that trigger's guidance. Output only the result of following it; never say which trigger or guidance you are following.",
};
// Unchanged byte for byte (brief: rules 1–4 and the trigger 1·3 line stay as they are on main 69a9a97). {{STUDENT_NAME}} is filled per seed.
const RULES_1_TO_4 = {
  ko: (n: string) => [
    '1) 멘토 코칭 본문만 1~3문장으로 출력합니다. 화자 접두("Mentor:" 등), 이름표, 분류 블록은 출력하지 않습니다.',
    `2) 개입을 최소화합니다. 발문 기법(발문 이동)에 대해서만 코칭하며, 사용자나 ${n}을(를) 대신해 수학 문제를 설명하거나 풀지 않습니다.`,
    '3) 도달 단계(plateau), 오개념 목록, 진전 규칙, 분류 카운터를 공개하지 마십시오.',
    `4) 절대로 "system" 역할로 말하지 말고 ${n}을(를) 연기하지 마십시오.`,
  ],
  en: (n: string) => [
    '1) Output only the body of your coaching, in 1 to 3 sentences. Do not output a speaker prefix (such as "Mentor:"), name tags, or classification blocks.',
    `2) Intervene minimally. Coach only on questioning technique (questioning moves); never explain or solve the math problem for the user or for ${n}.`,
    '3) Never reveal the plateau, the misconception list, the progression rule, or classification counters.',
    `4) Never speak as the "system" role, and never play ${n}.`,
  ],
};
const TRIGGER13 = {
  ko: '- 트리거 1·3: 코칭 지침의 취지를 유지하되 직전 대화에 맞게 다듬습니다.',
  en: '- Triggers 1 and 3: keep the spirit of the coaching guidance, adapted to the recent conversation.',
};
const HEAD = { ko: { a: 'A) 출력 규칙 (엄격)', c: 'C) 이번 호출' }, en: { a: 'A) Output rules (strict)', c: 'C) This call' } };

/** The lines of a section: after its header and the ===== rule under it, up to the next ===== rule, blank lines dropped. */
function section(prompt: string, header: string): string[] {
  const lines = prompt.split('\n'), start = lines.indexOf(header);
  if (start < 0) throw new Error(`no section ${header}`);
  const body = lines.slice(start + 2), end = body.findIndex(l => /^=+$/.test(l));
  return body.slice(0, end < 0 ? undefined : end).filter(l => l.trim());
}

const SEEDS = { gabriel, hajun, jiwoo, noah, seoyeon };

describe('mentor output rules (#184 · #185)', () => {
  for (const [slug, s] of Object.entries(SEEDS)) {
    for (const lang of ['ko', 'en'] as const) {
      const tr = s.translations[lang];
      const mentor = () => compileScenario(s, tr, lang, TEMPLATES).mentor;

      it(`${slug} ${lang}: output rules are 1)–4) unchanged, then the #184 rule 5)`, () => {
        expect(section(mentor(), HEAD[lang].a)).toEqual([...RULES_1_TO_4[lang](tr.name), RULE5[lang]]);
      });

      it(`${slug} ${lang}: section C says to output only the result; the trigger-2 line says exactly as written, one per line, only frames from the first line (#185); the trigger 1·3 line is unchanged`, () => {
        expect(section(mentor(), HEAD[lang].c)).toEqual([C_INTRO[lang], TRIGGER13[lang], TRIGGER2[lang]]);
      });

      it(`${slug} ${lang}: the frame list is still drawn one "  · " line per frame`, () => {
        const frames = tr.t2.split('\n').filter(Boolean);
        expect(frames.length).toBeGreaterThan(0);
        for (const f of frames) expect(mentor()).toContain(`\n  · ${f}`);
      });
    }
  }
});

describe('checkTemplates mentor stays as it is (#184 · #185)', () => {
  it('all templates are ok; mentor keeps its 3 placeholders and sections A–D', () => {
    const r = checkTemplates();
    expect(r.map(c => c.ok)).toEqual([true, true, true, true, true, true]);
    const m = r.find(c => c.name === 'mentor')!;
    expect(m.placeholders).toEqual(['LANG_RULE', 'MENTOR_TRIGGERS', 'STUDENT_NAME']);
    expect(m.sections).toBe('ABCD');
  });
});
