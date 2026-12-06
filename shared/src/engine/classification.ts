// [CLASSIFICATION] 블록 파서. 실 LLM 출력과 MOCK 출력이 같은 함수를 지난다(ADR-0001·0002).
import type { Criteria } from './adapter.ts';

export interface Classification { leverage: string; object: string | null }

/** 블록 뒤 첫 JSON 객체. 없거나 깨졌으면 null. */
function readBlock(text: string): Record<string, unknown> | null {
  const at = text.indexOf('[CLASSIFICATION]'); if (at < 0) return null;
  const open = text.indexOf('{', at), close = text.indexOf('}', open); if (open < 0 || close < 0) return null;
  let j: unknown; try { j = JSON.parse(text.slice(open, close + 1)); } catch { return null; }
  return typeof j === 'object' && j !== null ? j as Record<string, unknown> : null;
}

/** 미지 키는 무시(후일 targets_misconception 대비). 분류명이 기준에 없거나 JSON 이 깨지면 null → 파이프라인이 1회 재요청. */
export function parseClassification(text: string, criteria: Criteria): Classification | null {
  const j = readBlock(text); if (!j) return null;
  const { leverage, object } = j;
  if (typeof leverage !== 'string' || !criteria.leverage.some(r => r.name === leverage)) return null;
  const hasObj = criteria.object.length > 0;
  if (hasObj && (typeof object !== 'string' || !criteria.object.some(r => r.name === object))) return null;
  return { leverage, object: hasObj ? (object as string) : null };
}

/** #118: 예비교사가 그림을 지금 보여 달라고 했는지. 불리언 true 만 참이다 — 없거나 다른 값이면 false 이고 재요청하지 않는다. */
export const parseShowDrawing = (text: string): boolean => readBlock(text)?.show_drawing === true;
/** #156: 예비교사가 멘토에게 다음 발문·도움을 구했는지. parseShowDrawing 과 같은 규칙: 불리언 true 만 참, 재요청하지 않는다. */
export const parseHelpRequest = (text: string): boolean => readBlock(text)?.help_request === true;
/** 분석 출력 규칙([CLASSIFICATION] 블록)의 끝 줄들. prompts 의 rule 이 leverage/object 줄 + "," 뒤에 이 줄들을 그대로 그린다. */
export const CLS_RULE_TAIL = ['  "show_drawing": <true | false>,', '  "help_request": <true | false>', '}'] as const;
/**
 * #156 R1-01·R2-01: 컴파일된 분석 프롬프트의 출력 규칙이 help_request 를 요구하는지. CLS_RULE_TAIL 세 줄이 줄 단위로 그대로 이어질 때만 참이다:
 * 분류 기준 설명 속에 표기만 섞인 경우(한 줄 안의 인용)는 아니다. #156 전에 게시해 저장된 컴파일본은 show_drawing 줄 바로 뒤에 } 가 와서
 * 거짓이다: 그 저장본으로는 플래그를 읽지 않고 닫힌 목록만으로 판정한다(다시 게시하면 켜진다).
 */
export function declaresHelpRequest(analysisPrompt: string | null): boolean {
  const lines = analysisPrompt?.split('\n') ?? [];
  return lines.some((_, i) => CLS_RULE_TAIL.every((l, k) => lines[i + k] === l));
}

export function renderClassification(c: Classification, showDrawing?: boolean): string {
  return `[CLASSIFICATION]\n{\n  "leverage": ${JSON.stringify(c.leverage)}${c.object ? `,\n  "object": ${JSON.stringify(c.object)}` : ''}${showDrawing === undefined ? '' : `,\n  "show_drawing": ${showDrawing}`}\n}`;
}
