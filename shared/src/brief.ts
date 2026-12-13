// 안내 그림 자리의 규칙(#211, ADR-0007): 생성에 쓰는 글, "글이 바뀌었습니다" 판정, 저장이 채울 자리. 서버·목 API·위저드·채우기 CLI 가 같이 쓴다.
// 자리 하나 = null(아직 없음) | {spec, source}(그림 + 그 그림을 만든 글) | {removed: true}(관리자가 뺌). 모양은 api/schemas.ts 의 Translation 이 정한다.
import type { z } from 'zod';
import type * as S from './api/schemas.ts';
import type { DrawingSpec } from './drawing/spec.ts';

/** 그림 생성에 보내는 글의 상한(앞뒤 공백 제외). 저장되는 글에는 걸지 않는다: 넘으면 생성하지 않고 안내한다. */
export const DRAWING_DESCRIPTION_MAX = 2000;
/** "고칠 점"의 상한. */
export const BRIEF_NOTE_MAX = 500;
export const BRIEF_KINDS = ['problem', 'solution'] as const;
export type BriefKind = (typeof BRIEF_KINDS)[number];

type Lang = z.infer<typeof S.Lang>;
type Translation = z.infer<typeof S.Translation>;
/** 그림을 만든 글. student_solution 은 풀이 그림에만 있다. */
export interface BriefTexts { problem: string; student_solution?: string }
export type BriefInput = { ok: true } & BriefTexts | { ok: false; reason: 'empty' | 'too_long' };
export type BriefSlot = Translation['problem_drawing'] | Translation['solution_drawing'];

/** 그 언어판의 공개 문구에서 생성 입력을 고른다(원문 그대로). 풀이 그림은 문제와 풀이가 모두 있어야 한다. 내부 설정은 받지 않는다. */
export function briefInput(kind: BriefKind, t: Pick<Translation, 'problem' | 'student_solution'>): BriefInput {
  const texts: BriefTexts = kind === 'problem' ? { problem: t.problem } : { problem: t.problem, student_solution: t.student_solution };
  const lengths = Object.values(texts).map(v => v.trim().length);
  if (lengths.includes(0)) return { ok: false, reason: 'empty' };
  return lengths.reduce((a, b) => a + b) > DRAWING_DESCRIPTION_MAX ? { ok: false, reason: 'too_long' } : { ok: true, ...texts };
}

/** 그림 + 그 그림을 만든 글. */
export const briefSlot = (spec: DrawingSpec, { problem, student_solution }: BriefTexts) =>
  ({ spec, source: student_solution === undefined ? { problem } : { problem, student_solution } });

/** 패널과 예비교사 응답이 쓰는 값. 뺀 자리와 빈 자리는 둘 다 null. */
export const briefSpec = (slot: BriefSlot): DrawingSpec | null => slot && 'spec' in slot ? slot.spec : null;

/** 그림을 만든 글이 지금 글과 다른가(문자열 일치). 그림이 없으면 false. */
export function briefStale(kind: BriefKind, slot: BriefSlot, t: Pick<Translation, 'problem' | 'student_solution'>): boolean {
  if (!slot || !('spec' in slot)) return false;
  const source: BriefTexts = slot.source;
  return source.problem !== t.problem || (kind === 'solution' && source.student_solution !== t.student_solution);
}

type Editions = { translations: Record<Lang, Translation> };
export interface BriefTodo { lang: Lang; kind: BriefKind; input: Exclude<BriefInput, { reason: 'empty' }> }

/** 저장이 채울 자리: 비어 있고 글이 있는 자리. 글이 상한을 넘은 자리도 싣는다(만들지 않고 알린다). 그림이 있거나 뺀 자리는 없다. 저장은 여기서 본문에 키가 있던 자리(briefSent)만 남긴다. */
export const briefTodo = (s: Editions): BriefTodo[] => (['ko', 'en'] as const).flatMap(lang => BRIEF_KINDS.flatMap(kind => {
  const t = s.translations[lang], input = briefInput(kind, t);
  return t[`${kind}_drawing`] !== null || (!input.ok && input.reason === 'empty') ? [] : [{ lang, kind, input }];
}));

/** 저장 응답의 brief_drawings. 채우려던 자리가 저장된 행에서 그림을 가졌는지로 정한다: 겹친 저장이 넣은 그림도 이 저장의 관리자는 보지 못했다. */
export const briefOutcomes = (todo: BriefTodo[], stored: Editions) => todo.map(({ lang, kind, input }) =>
  ({ lang, kind, outcome: !input.ok ? 'too_long' as const : briefSpec(stored.translations[lang][`${kind}_drawing`]) ? 'generated' as const : 'failed' as const }));
