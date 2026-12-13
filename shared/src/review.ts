// 검수 자동 점검 c1~c9(D-23, 목업 autoChecks 이식). 활성 챗봇 언어판(s.lang)을 판정한다.
// c7(두 판 템플릿 구조 일치)은 prompts 의 checkTemplates() 결과를 호출자가 넘긴다 — shared 는 prompts 에 의존하지 않는다.
// c8(#202)은 경고만 한다(info, fail 없음): Taking Over 분류가 있는데 학생의 풀이가 비면 분석 프롬프트에 풀이가 없어, 되말하는 발화가 Taking Over 로 잘못 분류될 수 있다.
// c9(#227)도 경고만 한다(info, fail 없음): 레버리지 분류가 있는데 분류 기준의 글이 챗봇 언어와 다르면 알린다. 영어판은 설명이나 예시에 한글이 있으면, 한국어판은 비어 있지 않은 설명에 한글이 하나도 없으면 다르다고 본다(한글 = 음절과 자모).
import type { z } from 'zod';
import type { ReviewResult, ScenarioInput } from './api/schemas.ts';
import { usableKw } from './engine/engine.ts';
import { hasTakingOver } from './leverage.ts';

const ADULT_TERMS = /통분하면|공식은|알고리즘은|최소공배수|common denominator|least common multiple|the algorithm/i;
const HANGUL = /\p{Script=Hangul}/u;

export function autoChecks(s: z.infer<typeof ScenarioInput>, templatesOk: boolean): z.infer<typeof ReviewResult> {
  const t = s.translations[s.lang], i = s.internal, cls = s.classification;
  const rows = [...cls.leverage, ...cls.object];
  const other = s.lang === 'en' ? rows.some(r => HANGUL.test(r.desc) || HANGUL.test(r.ex)) : rows.some(r => r.desc.trim() !== '' && !HANGUL.test(r.desc));
  const checks: [string, boolean | 'info'][] = [
    ['c1', !!(t.name && t.problem && i.baseline && i.reasoning && i.goal)],
    ['c2', t.misconceptions.length > 0 && t.misconceptions.every(m => usableKw(m.kw) && m.h && m.c)],
    ['c3', !!(t.t1 && t.t2 && t.t3)],
    ['c4', !!(i.never && t.confused.length)],
    ['c5', !ADULT_TERMS.test([t.aha, ...t.misconceptions.map(m => m.c)].join(' '))],
    ['c6', cls.leverage.length ? rows.every(r => r.desc && r.ex) : 'info'],
    ['c7', templatesOk],
    ['c8', hasTakingOver(cls.leverage) && !t.student_solution.trim() ? 'info' : true],
    ['c9', cls.leverage.length && other ? 'info' : true],
  ];
  const auto = checks.map(([id, ok]) => ({ id: id as `c${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9}`, status: ok === 'info' ? 'info' as const : ok ? 'pass' as const : 'fail' as const }));
  return { auto, publishable: auto.every(c => c.status !== 'fail') };
}
