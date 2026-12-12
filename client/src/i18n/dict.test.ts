// #115: the custom-model placeholder shows an example ID. A listed ID there tells the admin to type what the list already offers,
// so the example must be an ID that no provider list holds (ko and en).
import providers from '@remath/shared/providers.json';
import { describe, expect, it } from 'vitest';
import { dict } from './dict.ts';

describe('customPh example (#115)', () => {
  it('names the same model ID in ko and en, and no provider list holds it', () => {
    const listed = Object.values(providers).flatMap(p => p.models.map(m => m.id));
    const ko = /\(예: (.+)\)$/.exec(dict.customPh.ko)?.[1], en = /\(e\.g\., (.+)\)$/.exec(dict.customPh.en)?.[1];
    expect(ko).toBeTruthy();
    expect(en).toBe(ko);
    expect(listed).not.toContain(ko);
  });
});

// #162: the Stage 1 MOCK notices are gone. The panel hint key is deleted. The AI settings notice states only what the API key
// field guarantees in every mode (T162-I3, option A): keys go in the key field; a saved key is masked on screen, in settings
// responses and in audit records; the key field's raw input is never written to application logs.
describe('MOCK notices (#162)', () => {
  it('the dictionary has no mockReplies key', () => {
    expect(Object.keys(dict)).not.toContain('mockReplies');
  });

  it('aiNotice (ko and en) names no stage, no MOCK engine, no "no real AI calls", no "only a masked value is kept"', () => {
    for (const text of [dict.aiNotice.ko, dict.aiNotice.en]) {
      for (const banned of ['1단계', 'Stage 1', 'MOCK', '실제 AI 호출은 없고', 'No real AI calls', '마스킹한 값만 보관']) expect(text).not.toContain(banned);
      expect(text).not.toMatch(/mock/i);
    }
  });

  // Each clause of the qualified guarantee, verbatim per locale: the field scope, the masked destinations, the log omission of the
  // key field's input. Dropping the qualification, a destination or a clause, or reversing one, fails (R1 F3, T162-I3).
  const CLAUSES = {
    ko: ['API 키는 키 입력란에만 넣으세요.', '저장한 키는 화면·설정 응답·감사 기록에서 앞부분과 끝 4자리만 보이게 마스킹되고', '키 입력란의 원문은 앱 로그에 남지 않습니다.'],
    en: ['Enter API keys only in the API key field.', 'A saved key is masked to its prefix and last 4 characters on screen, in settings responses and in audit records',
      'the raw input of the key field is never written to application logs.'],
  };
  // the whole notice as the coordinator decided it (T162-I3)
  const FULL = {
    ko: 'API 키는 키 입력란에만 넣으세요. 저장한 키는 화면·설정 응답·감사 기록에서 앞부분과 끝 4자리만 보이게 마스킹되고, 키 입력란의 원문은 앱 로그에 남지 않습니다.',
    en: 'Enter API keys only in the API key field. A saved key is masked to its prefix and last 4 characters on screen, in settings responses and in audit records, and the raw input of the key field is never written to application logs.',
  };
  for (const lang of ['ko', 'en'] as const) {
    it(`aiNotice ${lang} states the field-scoped guarantee: key field only, masked on screen / settings responses / audit records, key field input not logged`, () => {
      for (const clause of CLAUSES[lang]) expect(dict.aiNotice[lang]).toContain(clause);
      expect(dict.aiNotice[lang]).toBe(FULL[lang]);
    });
  }
  it('aiNotice keeps no unqualified raw-key claim (the whole-key promise of I1/I2)', () => {
    expect(dict.aiNotice.ko).not.toContain('키 원문은 응답');
    expect(dict.aiNotice.en).not.toContain('The raw key never appears in responses');
  });
});

// #202: the student's solution also feeds the analysis prompt, so its hint says so after the #110 sentences.
describe('hStudentSolution (#202)', () => {
  it('keeps the #110 sentences and adds that the analysis bot reads the solution (ko and en)', () => {
    expect(dict.hStudentSolution).toEqual({
      ko: '예비교사에게 보입니다. 풀이 과정과 학생이 말한 답만 적고, 오개념 진단·도달점은 넣지 않습니다. 분석 챗봇도 이 내용을 읽고, 예비교사의 발화가 학생의 풀이를 되말하는 것인지 판단합니다.',
      en: "Teachers see this. Write only the student's steps and stated answer, no diagnosis of the misconception and no goal. The analysis bot also reads it to tell whether a teacher's utterance restates the student's solution.",
    });
  });
});
