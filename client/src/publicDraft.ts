// 위자드 "초안 채우기"(#110): 관리자가 누를 때만 부른다. 저장 때는 부르지 않는다(보지 않은 baseline 문장이 공개되면 안 된다).
import type * as S from '@remath/shared';
import type { z } from 'zod';

type Draft = z.infer<typeof S.ScenarioInput>;

const empty = (s: string) => s.trim() === '';

/** 활성 언어판의 빈 공개 문구만 채운다: 학생 풀이 ← 초기 풀이(앞뒤 공백만 뺀다, 줄은 그대로), 수업 상황 ← 한 줄 소개. 쓴 내용은 그대로 둔다. */
export function fillPublicDraft(d: Draft): Draft {
  const tr = d.translations[d.lang];
  return { ...d, translations: { ...d.translations, [d.lang]: {
    ...tr,
    situation: empty(tr.situation) ? tr.description : tr.situation,
    student_solution: empty(tr.student_solution) ? d.internal.baseline.trim() : tr.student_solution,
  } } };
}
