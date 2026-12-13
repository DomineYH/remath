// 프롬프트 스파인(F-29~F-31, ADR-0001): 템플릿 12개 + 오버레이 주입 compileScenario + 그림 챗봇 drawingPrompt(#117)·briefDrawingPrompt(#211) + 두 판 구조 점검 checkTemplates(c7).
// 템플릿은 주입받는다: 브라우저(목 API)는 아래 `?raw` 번들 TEMPLATES 를, 서버(2단계)는 같은 .md 파일을 디스크에서 읽어 넘긴다.
import type { z } from 'zod';
import { DRAWING_COLORS, DRAWING_LIMITS, hasTakingOver, inSummary, type BriefKind } from '@remath/shared';
import { CLS_RULE_TAIL } from '@remath/shared/engine';
import type * as S from '@remath/shared';
import analysisEn from '../templates/analysis.en.md?raw';
import analysisKo from '../templates/analysis.ko.md?raw';
import briefProblemEn from '../templates/brief_problem.en.md?raw';
import briefProblemKo from '../templates/brief_problem.ko.md?raw';
import briefSolutionEn from '../templates/brief_solution.en.md?raw';
import briefSolutionKo from '../templates/brief_solution.ko.md?raw';
import drawingEn from '../templates/drawing.en.md?raw';
import drawingKo from '../templates/drawing.ko.md?raw';
import masterEn from '../templates/master.en.md?raw';
import masterKo from '../templates/master.ko.md?raw';
import mentorEn from '../templates/mentor.en.md?raw';
import mentorKo from '../templates/mentor.ko.md?raw';

type Lang = 'ko' | 'en';
type Row = { name: string; desc?: string; ex?: string };
const NAMES = ['master', 'analysis', 'mentor', 'drawing', 'brief_problem', 'brief_solution'] as const;
export type Templates = Record<(typeof NAMES)[number], Record<Lang, string>>;
export const TEMPLATES: Templates = { master: { ko: masterKo, en: masterEn }, analysis: { ko: analysisKo, en: analysisEn }, mentor: { ko: mentorKo, en: mentorEn }, drawing: { ko: drawingKo, en: drawingEn },
  brief_problem: { ko: briefProblemKo, en: briefProblemEn }, brief_solution: { ko: briefSolutionKo, en: briefSolutionEn } };

const LANG_RULE = {
  ko: '- 학생과 멘토의 모든 대사는 한국어로 작성합니다.\n- 학생은 해당 학년 아이의 자연스러운 한국어 구어체를 사용합니다.',
  en: '- All student and mentor lines are in English only, even if the scenario setup is written in Korean.\n- The student uses the natural spoken English of a child in that grade.\n- If the user writes in Korean, the student and mentor still answer in English.',
};
// 분류 블록은 분석 챗봇만 낸다(ADR-0001, #163): 이 줄은 분석 프롬프트의 언어 규칙에만 붙인다.
const CLS_LANG_RULE = {
  ko: '- [CLASSIFICATION] 블록의 키와 분류명은 정의된 그대로 유지합니다.',
  en: '- Keep the keys and category names of the [CLASSIFICATION] block exactly as defined.',
};
// #183: Taking Over 와 다른 레버리지의 경계(마지막 줄은 #166: 학생이 이미 한 말을 되말하는 발화). 레버리지에 이름이 정확히 `Taking Over` 인 분류가 있을 때만 그 목록 뒤에 붙는다(시나리오 데이터가 아닌 고정 문구).
const TAKING_OVER_RULE = {
  ko: `Taking Over 경계:
- Taking Over는 예비 교사 발화가 답, 추론 단계, 따라 할 절차를 직접 말하거나 형식적 방법(통분, 식 쓰기, 알고리즘)을 요구할 때입니다.
- 학생이 자기 그림·조각·전략 위에서 무엇을 해 보거나(자르기, 세기, 비교하기, 이름 붙이기) 예측하게 하고 결과는 학생이 찾게 두는 질문은 Taking Over가 아닙니다. "~해 보면 어떨까?" 같은 제안 꼴이어도 같습니다. 분류의 설명에 따라 Eliciting이나 Extending으로 분류합니다. 한 번의 탐색 동작(조각 하나를 반으로 자르기, 세어 보기 등)을 권하는 것은 풀이 길을 학생에게 남깁니다. 반면 교사가 풀이 절차, 형식적 방법(통분 등), 추론 단계를 정해 주면, 학생이 자기 그림 위에서 하거나 마지막 답을 스스로 구하게 해도 Taking Over입니다.
- 수학 내용 없이 도움이나 힌트를 줄지 묻기만 하는 말("힌트 줄까?", "도와줄까?")은 Taking Over가 아닙니다. Other로 분류합니다. 같은 발화가 힌트 내용까지 말하면 그 힌트 내용으로 판단합니다.
- 질문 꼴이어도 방법이나 추론 단계를 넣어 주거나 결론을 이미 정해진 것처럼 말하는 발화는 Taking Over입니다. 예: "분모를 같게 통분해 볼까?" / "3/4이 반 컵보다 크고 3/6은 딱 반 컵이니까 합치면 당연히 1컵보다 많지 않을까?" 근거나 방법은 주지 않고 두 양이 같은지, 어느 쪽이 더 큰지 학생이 따져 보게 묻기만 하는 질문은 Taking Over가 아닙니다. 분류의 설명에 따라 Eliciting이나 Extending으로 분류합니다.
- 학생이 이 대화에서 이미 한 말이나 대화 전에 풀이에 적어 둔 내용을, 새 내용을 보태지 않고 되말하거나 요약해서 확인하는 발화는 Taking Over가 아닙니다. 학생이 그 말을 직전 대사가 아니라 더 앞의 대사에서 했어도, "~라는 거지?"처럼 예/아니오로 답하는 꼴이어도 같습니다. 학생 자신의 추론, 답, 결론을 되말하는 것은 교사가 그것을 말해 주거나 정해 주는 것이 아닙니다. 분류의 설명에 따라 Eliciting으로 분류합니다. 반면 되말하면서 학생이 말하지도 풀이에 적지도 않은 수, 추론, 방법을 보태면 Taking Over입니다. 예: 학생이 "색종이를 반으로 접고 또 반으로 접었더니 네 칸이 됐어요"라고만 말했을 때, "그러니까 반으로 두 번 접어서 네 칸이 됐다는 거지?"는 Taking Over가 아니지만, "그러니까 한 번 더 접으면 여덟 칸이 된다는 뜻이지?"는 Taking Over입니다.`,
  en: `Taking Over boundaries:
- Taking Over is when the teacher's utterance states the answer, the reasoning steps or a procedure to follow, or demands a formal method (finding a common denominator, writing an equation, an algorithm).
- A question that has the student do something on their own drawing, pieces or strategy (cut, count, compare, name) or predict, and leaves the result for the student to find, is not Taking Over, even in suggestion form ("What if you…?"). Classify it as Eliciting or Extending according to the category descriptions. Suggesting a single exploratory move (such as cutting one piece in half or counting) leaves the solution path to the student. But if the teacher lays out a solution procedure, a formal method (such as a common denominator) or the reasoning steps, it is Taking Over even when the student carries it out on their own drawing or finds the final answer.
- An utterance that only asks whether to give help or a hint, with no math content ("Do you need help?", "Do you want a hint?"), is Other, not Taking Over. If the same utterance also states the hint's content, judge it by that content.
- An utterance that puts in a method or reasoning steps, or states the conclusion as already settled, is Taking Over even in question form. Examples: "Shall we find a common denominator?" / "3/4 is more than half a cup and 3/6 is exactly half a cup, so together it must be more than 1 cup, right?" A question that only asks the student to judge whether two amounts are equal or which is larger, without giving the reasoning or a method, is not Taking Over. Classify it as Eliciting or Extending according to the category descriptions.
- An utterance that restates or summarizes something the student has already said in this conversation or wrote in their solution before it, without adding anything new, to check it, is not Taking Over. This holds even when the student said it in an earlier line rather than the previous one, and even in yes/no form ("So you mean …?"). Restating the student's own reasoning, answer or conclusion is not the teacher stating it or settling it. Classify it as Eliciting according to the category descriptions. But if the restatement adds a number, an inference or a method the student has neither said nor written, it is Taking Over. Example: when the student has said only "I folded the paper in half and then in half again, and got four parts", "So you folded it in half twice and got four parts?" is not Taking Over, but "So one more fold would make eight parts, right?" is Taking Over.`,
};
// #166: 경계 뒤에 붙는 학생의 풀이(student_solution)의 머리줄. 되말하는 내용이 대화가 아니라 풀이에만 있을 수 있다.
const SOLUTION_HEADING = {
  ko: '학생의 풀이(학생이 대화 전에 적어 둔 것으로, 예비 교사 화면에도 보입니다. 틀릴 수 있으며 분류 대상이 아닙니다. 발화가 학생의 생각을 되말하는지 볼 때만 참고합니다):',
  en: "The student's solution (written by the student before the conversation and also shown to the teacher; it may be wrong and is not classified; use it only to see whether an utterance restates the student's own thinking):",
};
const takingOverRule = (lev: Row[], lang: Lang, solution: string) => hasTakingOver(lev)
  ? '\n\n' + TAKING_OVER_RULE[lang] + (solution && `\n\n${SOLUTION_HEADING[lang]}\n${solution}`) : '';
// 출력 블록의 끝 줄(show_drawing·help_request·}): 서버가 저장본이 help_request 를 요구하는지 이 줄들로 본다(declaresHelpRequest, #156).
const RULE_TAIL = CLS_RULE_TAIL.join('\n');
const MISSING = { ko: (k: string) => `(${k} 미입력)`, en: (k: string) => `(${k} not provided)` };
const names = (rows: Row[]) => rows.map(r => r.name).join(' | ');
const frames = (s: string) => (s || '').split('\n').filter(Boolean).map(x => '  · ' + x).join('\n');
const list = (rows: Row[], lang: Lang) => rows.map(r => {
  const ex = (r.ex || '').split('\n').map(x => x.trim()).filter(Boolean);
  return `- ${r.name}: ${r.desc || T[lang].none}` + (ex.length ? `\n  ${T[lang].ex}: ${ex.map(x => '"' + x + '"').join(' / ')}` : '');
}).join('\n');
type Tr = Pick<z.infer<typeof S.Translation>, 'name' | 'description' | 'problem' | 'chars' | 't1' | 't2' | 't3' | 'student_solution'>;
// 플레이스홀더 값 조립에 쓰는 고정 문구(언어별). 템플릿이 아니라 compile 상수다.
const T = {
  ko: { cls: (lev: Row[], obj: Row[], solution: string) => `사용자의 가장 최근 메시지에 대해 다음 항목으로 분류하십시오. 각 분류의 설명과 예시를 근거로 판단합니다.\n\n레버리지(Leverage) (정확히 하나 선택):\n${list(lev, 'ko')}` + takingOverRule(lev, 'ko', solution) + (obj.length ? `\n\n대상 영역(Object) (정확히 하나 선택):\n${list(obj, 'ko')}` : ''),
    rule: (lev: Row[], obj: Row[]) => `출력은 정확히 다음 블록 하나뿐입니다 (백틱이나 추가 텍스트 없이):\n[CLASSIFICATION]\n{\n  "leverage": "<${names(lev)}>"${obj.length ? `,\n  "object": "<${names(obj)}>"` : ''},\n${RULE_TAIL}`,
    end: (lev: Row[]) => `사용된 레버리지 카테고리(${names(lev)})에만 집중하여 예비 교사를 위한 요약과 피드백을 2~4문장으로 씁니다. 4문장을 넘기지 마십시오. 카테고리마다 한 문장씩 나열하지 말고 가장 중요한 점을 묶어 씁니다.\n대상 영역(Object) 카테고리는 언급하지 마십시오.\n도달 단계(plateau), 오개념 목록, 진전 규칙을 공개하지 마십시오.\n도달점이나 학생이 도달점에 닿았는지는 언급하지 마십시오.\n[CLASSIFICATION] 블록이나 다른 형식 없이 문장만 출력합니다.`,
    trig: (n: string, t: Tr) => `트리거 1 — 주도권 빼앗기(Taking Over): 사용자가 ${n}이(가) 이해하지 못하는 형식적 방법을 강요하거나 ${n}의 전략과 거리가 먼 방법을 물었을 때.\n- 코칭 지침: ${t.t1}\n\n트리거 2 — 도움 요청: 사용자가 멘토에게 명시적으로 도움을 요청했을 때.\n- 제시할 질문 프레임:\n${frames(t.t2)}\n\n트리거 3 — 도달점 도달: 모든 오개념이 교정되었을 때.\n- 코칭 지침: ${t.t3}`,
    none: '(설명 없음)', ex: '예시' },
  en: { cls: (lev: Row[], obj: Row[], solution: string) => `Classify the user's most recent message using the categories below. Judge by each category's description and examples.\n\nLeverage (choose exactly one):\n${list(lev, 'en')}` + takingOverRule(lev, 'en', solution) + (obj.length ? `\n\nObject (choose exactly one):\n${list(obj, 'en')}` : ''),
    rule: (lev: Row[], obj: Row[]) => `Your output is exactly this one block (no backticks, no extra text):\n[CLASSIFICATION]\n{\n  "leverage": "<${names(lev)}>"${obj.length ? `,\n  "object": "<${names(obj)}>"` : ''},\n${RULE_TAIL}`,
    end: (lev: Row[]) => `Focus only on the leverage categories used (${names(lev)}) and write a 2 to 4 sentence summary with feedback for the pre-service teacher. Never exceed 4 sentences. Do not give each category its own sentence; group the most important points.\nDo not mention Object categories.\nDo not reveal the plateau, the misconception list, or the progression rule.\nDo not mention the goal or whether the student reached it.\nOutput sentences only, with no [CLASSIFICATION] block or other formatting.`,
    trig: (n: string, t: Tr) => `Trigger 1 — Taking Over: the user pushes a formal method ${n} does not understand, or asks about a method far from ${n}'s strategy.\n- Coaching guidance: ${t.t1}\n\nTrigger 2 — Help request: the user explicitly asks the mentor for help.\n- Question frames to offer:\n${frames(t.t2)}\n\nTrigger 3 — Goal reached: every misconception has been corrected.\n- Coaching guidance: ${t.t3}`,
    none: '(no description)', ex: 'Examples' },
};

export const placeholders = (text: string) => [...new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]))].sort();
const sections = (text: string) => text.split('\n').filter(l => /^[A-H]\) /.test(l)).map(l => l[0]);
const fill = (text: string, map: Record<string, string | undefined>, lang: Lang) => text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => map[k] || MISSING[lang](k));

/** 검수 자동 점검 c7(두 판 구조 일치): 템플릿별로 플레이스홀더 집합과 섹션 글자열이 같아야 ok. */
export function checkTemplates(templates: Templates = TEMPLATES) {
  return NAMES.map(name => {
    const { ko, en } = templates[name];
    const ok = placeholders(ko).join() === placeholders(en).join() && sections(ko).join() === sections(en).join();
    return { name, ok, placeholders: placeholders(ko), sections: sections(ko).join('') };
  });
}

/** 오버레이 주입(F-29). s = 시나리오(ScenarioInput 모양), tr = 그 lang 언어판, lang = 챗봇 언어. 분류 기준이 없으면 analysis = null. mentor_prefix 는 주입하지 않는다(UI 전용). */
export function compileScenario(s: Pick<z.infer<typeof S.ScenarioInput>, 'student_prefix' | 'internal' | 'classification'>, tr: Tr, lang: Lang, templates: Templates): z.infer<typeof S.Compiled> {
  const i = s.internal, lev = s.classification.leverage, obj = lev.length ? s.classification.object : [];
  const map = {
    STUDENT_PREFIX: s.student_prefix, STUDENT_NAME: tr.name, STUDENT_SHORT_DESC: tr.description, CHARACTERISTICS: tr.chars,
    MATH_PROBLEM: tr.problem && '"' + tr.problem + '"',
    BASELINE_SOLUTION: i.baseline, DRAWING_DESCRIPTION: i.drawing, REASONING_PROFILE: i.reasoning, NEVER_UNDERSTANDS: i.never,
    PLATEAU_OR_GOAL: i.goal, PROGRESSION_RULE: i.prog,
    MISCONCEPTIONS_LIST: i.misconceptions.map((m, n) => `${n + 1}) ${m.text}`).join('\n'),
    CLS_SECTION: lev.length ? T[lang].cls(lev, obj, tr.student_solution.trim()) : '', CLS_RULE: lev.length ? T[lang].rule(lev, obj) : '', END_RULE: lev.length ? T[lang].end(lev.filter(r => inSummary(r.name))) : '',
    MENTOR_TRIGGERS: tr.name && T[lang].trig(tr.name, tr), LANG_RULE: LANG_RULE[lang],
  };
  return { student: fill(templates.master[lang], map, lang), analysis: lev.length ? fill(templates.analysis[lang], { ...map, LANG_RULE: LANG_RULE[lang] + '\n' + CLS_LANG_RULE[lang] }, lang) : null, mentor: fill(templates.mentor[lang], map, lang) };
}

/** 그림 템플릿 하나에 스펙의 한도·색(DRAWING_LIMITS·DRAWING_COLORS)을 채운다. */
function fillSpec(template: string, lang: Lang): string {
  const L = DRAWING_LIMITS, range = ([a, b]: readonly [number, number]) => `${a}–${b}`;
  return fill(template, {
    CANVAS_MIN: String(L.canvasMin), CANVAS_MAX: String(L.canvasMax), MAX_SHAPES: String(L.shapes), MAX_TEXT: String(L.text), COLORS: DRAWING_COLORS.join(', '),
    SW_RANGE: range(L.sw), TEXT_SIZE_RANGE: range(L.size), MARK_SIZE_RANGE: range(L.mark),
  }, lang);
}
/** 그림 챗봇 system(#117). 시나리오 값은 없고 스펙의 한도·색만 채운다. 묘사는 사용자 메시지로 간다. */
export const drawingPrompt = (lang: Lang, templates: Templates): string => fillSpec(templates.drawing[lang], lang);
/** 안내 그림 system(#211, ADR-0007). 문제 그림은 상황만, 풀이 그림은 학생의 풀이를 틀린 곳까지 그대로. 공개 문구는 사용자 메시지로 간다. */
export const briefDrawingPrompt = (kind: BriefKind, lang: Lang, templates: Templates): string => fillSpec(templates[`brief_${kind}`][lang], lang);
