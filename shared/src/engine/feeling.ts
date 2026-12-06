// 학생 발화 옆 감정 이모지(#131). 그 턴에 이미 기록된 값(교사 발화·leverage·trigger)만 보는 순수 함수: 실시간 턴과 다시 보기가 같은 답을 낸다.
import { LEVERAGE, TRIGGER, type Trigger } from '../leverage.ts';
import type { Lang } from './adapter.ts';
import { isGreetingOnly } from './engine.ts';

export type Feeling = '🤩' | '😕' | '😄' | '🤔' | '😐';
/** text = 그 턴의 예비교사 발화, leverage = 그 발화의 분류, trigger = 그 턴의 멘토 트리거, name = 학생 이름(언어판). */
export interface FeelingInput { text: string; leverage: string | null; trigger: Trigger | null; lang: Lang; name: string }

/** 칭찬(HELP_RE 처럼 언어별 키워드). 작게 두고 테스트로 고정한다. 부정 바로 뒤(ko 낱말 안, en not·n't·never 사이에 so·that·very·too·really·a·an 허용)와
 * "좋아하다", "좋아 보여", "nice to meet/see/talk" 는 칭찬이 아니다. */
export const PRAISE_RE: Record<Lang, RegExp> = {
  ko: /(?<!(?<![가-힣])안 ?)(?:잘 ?(?:했|그렸|풀었)(?:어|네)|훌륭해|멋져|멋진|대단해|좋은 생각|좋아(?!하|해|했| 보))/,
  en: /(?<!(?:\bnot|\bnever|n['’]t)(?:\s+(?:so|that|very|too|really|a|an))*\s+)\b(?:good job|great job|good work|good thinking|good idea|well done|great|nice(?! to (?:meet|see|talk))|excellent|awesome)\b/i,
};

/** 절은 `, . ! ? …` 뒤에 공백이나 글의 끝이 오면 끝난다(0.5, 3/4 는 나뉘지 않는다). ? 로 끝나는 절의 키워드는 세지 않는다: "잘했어! 어떻게 생각했어?" 는 칭찬이다. */
function isPraise(text: string, lang: Lang): boolean {
  return text.split(/(?<=[,.!?…])\s+/).some(clause => !clause.trimEnd().endsWith('?') && PRAISE_RE[lang].test(clause));
}

/** 먼저 맞는 것: 도달 🤩 → Taking Over 😕 → (트리거 없는) 인사만 = 없음 → 칭찬 😄 → 도움 요청·끌어내기·확장 🤔 → 그 밖 😐. */
export function feelingFor({ text, leverage, trigger, lang, name }: FeelingInput): Feeling | null {
  if (trigger === TRIGGER.goal) return '🤩';
  if (trigger === TRIGGER.takingOver) return '😕';
  if (trigger === null && isGreetingOnly(text, lang, name)) return null;
  if (isPraise(text, lang)) return '😄';
  if (trigger === TRIGGER.help || leverage === LEVERAGE.eliciting || leverage === LEVERAGE.extending) return '🤔';
  return '😐';
}
