// 위자드 "초안 채우기"(#110): 누를 때만, 활성 언어판의 빈 공개 문구만 채운다. 학생 풀이 ← 초기 풀이, 수업 상황 ← 한 줄 소개.
import { describe, expect, it } from 'vitest';
import * as S from '@remath/shared';
import { fillPublicDraft } from './publicDraft.ts';

const BASELINE = '- 자 그림에 "7"과 "65"를 적음.\n- 답: 0.65 m가 더 길다.';
const draft = (o: { lang?: 'ko' | 'en'; baseline?: string; ko?: object; en?: object } = {}) => S.ScenarioInput.parse({
  lang: o.lang ?? 'ko', student_prefix: '🐱', mentor_prefix: '🦉', grade: '', classification: { leverage: [], object: [] },
  internal: { baseline: o.baseline ?? `\n  ${BASELINE}  \n` },
  translations: { ko: { name: '서연', description: '자로 소수를 비교하는 4학년', ...o.ko }, en: { name: 'Seoyeon', description: 'A 4th grader comparing decimals', ...o.en } },
});
const pub = (t: { situation: string; student_solution: string }) => [t.situation, t.student_solution];

describe('fillPublicDraft', () => {
  it('both empty: student_solution = the trimmed baseline with its lines kept, situation = the one-line intro', () => {
    expect(pub(fillPublicDraft(draft()).translations.ko)).toEqual(['자로 소수를 비교하는 4학년', BASELINE]);
  });
  it('a written field is left exactly as it is; only the empty one is filled', () => {
    const d = fillPublicDraft(draft({ ko: { situation: ' 내가 쓴 상황 ' } }));
    expect(pub(d.translations.ko)).toEqual([' 내가 쓴 상황 ', BASELINE]);
    const e = fillPublicDraft(draft({ ko: { student_solution: '다듬은 풀이' } }));
    expect(pub(e.translations.ko)).toEqual(['자로 소수를 비교하는 4학년', '다듬은 풀이']);
  });
  it('both written: nothing changes', () => {
    const d = draft({ ko: { situation: '상황', student_solution: '풀이' } });
    expect(fillPublicDraft(d)).toEqual(d);
  });
  it('a whitespace-only field counts as empty', () => {
    expect(pub(fillPublicDraft(draft({ ko: { situation: '  \n ', student_solution: '\t' } })).translations.ko)).toEqual(['자로 소수를 비교하는 4학년', BASELINE]);
  });
  it('fills the active edition only; the other edition is untouched', () => {
    const d = fillPublicDraft(draft({ lang: 'en' }));
    expect(pub(d.translations.en)).toEqual(['A 4th grader comparing decimals', BASELINE]);
    expect(pub(d.translations.ko)).toEqual(['', '']);
  });
  it('an empty baseline leaves student_solution \'\'', () => {
    expect(fillPublicDraft(draft({ baseline: ' \n ' })).translations.ko.student_solution).toBe('');
  });
  it('does not change anything else in the draft', () => {
    const d = draft(), f = fillPublicDraft(d);
    expect({ ...f, translations: { ...f.translations, ko: { ...f.translations.ko, situation: '', student_solution: '' } } }).toEqual(d);
  });
});
