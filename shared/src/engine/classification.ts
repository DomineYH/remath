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
/**
 * #156 R1-01: 컴파일된 분석 프롬프트의 출력 규칙이 help_request 를 요구하는지(prompts 의 rule 이 그리는 그 줄). #156 전에 게시해 저장된
 * 컴파일본에는 이 줄이 없다: 그 저장본으로는 플래그를 읽지 않고 닫힌 목록만으로 판정한다(다시 게시하면 켜진다).
 */
export const declaresHelpRequest = (analysisPrompt: string | null): boolean => !!analysisPrompt?.includes('"help_request": <true | false>');

export function renderClassification(c: Classification, showDrawing?: boolean): string {
  return `[CLASSIFICATION]\n{\n  "leverage": ${JSON.stringify(c.leverage)}${c.object ? `,\n  "object": ${JSON.stringify(c.object)}` : ''}${showDrawing === undefined ? '' : `,\n  "show_drawing": ${showDrawing}`}\n}`;
}
