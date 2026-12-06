// 학생 발화 옆 감정 이모지(#131). 그 턴에 이미 기록된 값(교사 발화·leverage·trigger)만 보는 순수 함수: 실시간 턴과 다시 보기가 같은 답을 낸다.
import type { Trigger } from '../leverage.ts';
import type { Lang } from './adapter.ts';

export type Feeling = '🤩' | '😕' | '😄' | '🤔' | '😐';
/** text = 그 턴의 예비교사 발화, leverage = 그 발화의 분류, trigger = 그 턴의 멘토 트리거, name = 학생 이름(언어판). */
export interface FeelingInput { text: string; leverage: string | null; trigger: Trigger | null; lang: Lang; name: string }

export function feelingFor(input: FeelingInput): Feeling | null {
  void input;
  return null;
}
