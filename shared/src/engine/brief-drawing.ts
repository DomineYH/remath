// 안내 그림(#211, ADR-0007): 공개 문구 → 도형 스펙. 검증과 1회 재요청은 대화 중 그림과 같은 askDrawing 이 한다.
import { briefSlot, type BriefKind, type BriefTexts, type BriefTodo } from '../brief.ts';
import type { DrawingSpec } from '../drawing/spec.ts';
import type { Lang } from './adapter.ts';
import { askDrawing, type DrawingResult } from './drawing.ts';
import type { BotCfg } from './pipeline.ts';

/** 생성 한 번의 입력. note("고칠 점")와 previous(앞 그림)는 위저드에서 고쳐 다시 만들 때만 있다. 내부 설정이 들어올 자리는 없다(ADR-0003). */
export interface BriefRequest extends BriefTexts { kind: BriefKind; note?: string; previous?: DrawingSpec }

/** 유니코드 줄 경계 전체(UTS #18 RL1.6). drawing.ts 의 oneLine 과 같은 집합이다. */
const LINE_BREAK = /\r\n|[\n\v\f\r\u0085\u2028\u2029]/;
/** 관리자가 쓴 글은 줄마다 "| " 를 붙여 보낸다: 글 안의 줄이 꼬리표 줄이 될 수 없다. */
const quoted = (s: string) => s.trim().split(LINE_BREAK).map(l => `| ${l}`.trimEnd());
/** JSON 은 U+0085·U+2028·U+2029 를 그대로 두므로 마저 이스케이프한다: 라벨 안의 줄 경계도 한 줄에 남는다. */
const jsonLine = (spec: DrawingSpec) => JSON.stringify(spec).replace(/[\u0085\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** 사용자 메시지. 꼬리표의 뜻은 brief_problem·brief_solution 템플릿 A절에 있다. 앞 그림은 고칠 점과 함께만 보낸다. */
export function briefMessage({ kind, problem, student_solution = '', note, previous }: BriefRequest): string {
  const blocks = [['[PROBLEM]', ...quoted(problem)]];
  if (kind === 'solution') blocks.push(['[SOLUTION]', ...quoted(student_solution)]);
  if (note?.trim()) {
    if (previous) blocks.push(['[PREVIOUS]', jsonLine(previous)]);
    blocks.push(['[NOTE]', ...quoted(note)]);
  }
  return blocks.map(b => b.join('\n')).join('\n\n');
}

/** 던지지 않는다: 실패는 결과의 failure 로 돌려주고 로그는 부른 쪽이 남긴다. */
export const generateBriefDrawing = (p: { bot: BotCfg; system: string; brief: BriefRequest; signal?: AbortSignal }): Promise<DrawingResult> =>
  askDrawing(p, briefMessage(p.brief), { role: 'drawing', slug: null, brief: { kind: p.brief.kind, revised: !!p.brief.note?.trim() } });

/** 저장이 빈 자리를 채우는 순서(서버와 목 API 가 같이 쓴다). 모든 자리를 동시에 만들고 되는 대로 write 한다. write 는 그 자리가 아직 비어 있고 글이 그대로일 때만 쓴다.
 *  던지지 않는다: 한 자리의 실패가 저장이나 다른 자리를 막지 않는다. gone(클라이언트 끊김) 뒤에는 쓰지 않는다. 결과는 다시 읽은 행에서 본다(briefOutcomes). */
export async function fillBriefDrawings(p: {
  todo: BriefTodo[]; generate: (lang: Lang, brief: BriefRequest) => Promise<DrawingSpec | null>;
  write: (at: BriefTodo, slot: ReturnType<typeof briefSlot>) => Promise<unknown>; gone?: AbortSignal;
}): Promise<void> {
  await Promise.allSettled(p.todo.map(async at => {
    const { input, kind, lang } = at;
    if (!input.ok) return;
    const spec = await p.generate(lang, { kind, problem: input.problem, student_solution: input.student_solution });
    if (spec && !p.gone?.aborted) await p.write(at, briefSlot(spec, input));
  }));
}
