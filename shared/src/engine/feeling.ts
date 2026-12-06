// 학생 발화 옆 감정 이모지(#131). 그 턴에 이미 기록된 값(교사 발화·leverage·trigger)만 보는 순수 함수: 실시간 턴과 다시 보기가 같은 답을 낸다.
import { LEVERAGE, TRIGGER, type Trigger } from '../leverage.ts';
import type { Lang } from './adapter.ts';
import { isGreetingOnly } from './engine.ts';

export type Feeling = '🤩' | '😕' | '😄' | '🤔' | '😐';
/** text = 그 턴의 예비교사 발화, leverage = 그 발화의 분류, trigger = 그 턴의 멘토 트리거, name = 학생 이름(언어판). */
export interface FeelingInput { text: string; leverage: string | null; trigger: Trigger | null; lang: Lang; name: string }

/** 칭찬 키워드(HELP_RE 처럼 언어별). 작게 두고 테스트로 고정한다. "좋아하다", 키워드 바로 뒤의 "보이지·보이진·보이질"(보이지에는 는·도·가·를·만은이 붙을 수 있다)+"않·못·안"(띄어쓰기는 선택: 멋져 보이지는 않아, 좋아 보이지않아, 좋아 보이질 못해), "nice to meet/see/talk" 는 칭찬이 아니다. "좋아 보이지만" 은 칭찬이다. "좋아 보여", "멋져 보여" 는 칭찬이다. */
const PRAISE_KEYWORD_RE: Record<Lang, RegExp> = {
  ko: /잘 ?(?:했|그렸|풀었)(?:어|네)|(?:훌륭해|멋져|대단해|좋아(?!하|해|했))(?! ?보이(?:지(?:는|도|가|를|만은)?|진|질) ?(?:않|못|안))|멋진|좋은 생각/g,
  en: /\b(?:good job|great job|good work|good thinking|good idea|well done|great|nice(?! to (?:meet|see|talk)\b)|excellent|awesome)\b/gi,
};

/** 키워드 바로 앞이 부정이면 칭찬이 아니다. ko: 낱말 안(글자·숫자 뒤의 안은 아니다: 그동안, 제안, 2안). en: not·never·~n't 사이에 so·that·very·too·really·a·an 과 look(ing)·seem(ing)·sound(ing)·like·be·to 허용(looks·looked 같은 굴절형은 아니다: never looked so great 는 칭찬). */
const NEGATION_BEFORE_RE: Record<Lang, RegExp> = {
  ko: /(?:^|[^\p{L}\p{M}\p{N}])안 ?$/u,
  en: /(?:\b(?:not|never)|n['’]t)(?:\s+(?:so|that|very|too|really|a|an|look(?:ing)?|seem(?:ing)?|sound(?:ing)?|like|be|to))*\s+$/i,
};

/** 부정은 키워드가 맞은 자리에서만 본다: 부정 낱말이 키워드 앞 64자 안에서 시작해야 한다. 이 한도 덕에 긴 발화에서도 판정이 글 길이에 비례한다
 * (가변 길이 lookbehind 는 JavaScriptCore 에서 제곱으로 느려진다). 그 앞 한 글자는 낱말 경계로만 본다: Whenever 의 never, knot 의 not 은 부정이 아니다.
 * 끝에 붙는 부정은 한 자리에서만 시작할 수 있어(사이 낱말에 부정이 없다) 맞은 자리만 보면 된다. */
const NEGATION_WINDOW = 64;

function negatedAt(clause: string, index: number, lang: Lang): boolean {
  const start = Math.max(0, index - NEGATION_WINDOW - 1);
  const m = NEGATION_BEFORE_RE[lang].exec(clause.slice(start, index));
  return m !== null && start + m.index >= index - NEGATION_WINDOW;
}

function hasPraiseKeyword(clause: string, lang: Lang): boolean {
  for (const { index } of clause.matchAll(PRAISE_KEYWORD_RE[lang])) if (!negatedAt(clause, index, lang)) return true;
  return false;
}

/** 절은 `, . ! ? …` 뒤에 공백이나 글의 끝이 오면 끝난다(0.5, 3/4 는 나뉘지 않는다). 끝의 !·? 묶음에 ? 가 있는 절(좋아?, 좋아?!, 좋아!?!)의 키워드는 세지 않는다: "잘했어! 어떻게 생각했어?" 는 칭찬이다. */
function isPraise(text: string, lang: Lang): boolean {
  return text.split(/(?<=[,.!?…])\s+/).some(clause => !endsAsQuestion(clause.trimEnd()) && hasPraiseKeyword(clause, lang));
}

/** 끝에서부터 !·? 묶음을 훑는다. 정규식 \?[!?]*$ 는 ?! 가 길게 이어지다 다른 글자로 끝나면 글 길이의 제곱으로 느려진다. */
function endsAsQuestion(clause: string): boolean {
  let i = clause.length;
  while (i > 0 && (clause[i - 1] === '!' || clause[i - 1] === '?')) i--;
  return clause.includes('?', i);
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
