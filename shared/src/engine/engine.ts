// 서버 규칙 엔진 (ADR-0002, 목업 engineTurn 이식). MOCK·실 LLM 경로가 같은 함수를 쓴다. 어댑터가 아니다.
import type { z } from 'zod';
import type { SessionReport as SessionReportSchema } from '../api/schemas.ts';
import type { ClassificationRow, Lang, ReportInput, TurnDirective } from './adapter.ts';
import type { Classification } from './classification.ts';
import { inSummary, LEVERAGE, TRIGGER } from '../leverage.ts';

export interface Misconception { kw: string; h: string; c: string }
export interface StudentLines { name: string; misconceptions: Misconception[]; confused: string[]; aha: string }
/** sessions.progress.mis · counts · goal_reached + turns 집계(trigger=1 횟수). 회전 인덱스는 저장하지 않는다. */
export interface SessionState { mis: number[]; counts: Record<string, number>; goalReached: boolean; takeOverCount: number }

const END_SESSION_RE = /^end session$/i;
/** 종료 명령 판정의 단일 출처(ADR-0002 순서 1, D-15): 앞뒤 공백을 뗀 문장이 END SESSION(대소문자 무시)과 정확히 같다. */
export const isEndSession = (text: string) => END_SESSION_RE.test(text.trim());
/** 도움 요청 턴의 학생 고정 문구: LLM 을 부르지 않는다(실 LLM·MOCK 공통). */
export const HELP_LINE: Record<Lang, string> = { ko: '음… 저 아직 생각 중이에요.', en: "Um… I'm still thinking." };
/**
 * 인사만 있는 턴(#100): 사교 구절과 구분자만으로 글 끝까지 소비될 때(사교 구절이 하나 이상). 모르는 낱말·숫자·기호가 나오면 false.
 * 구절은 끝이 정해진 완결 구절만 둔다: 꼬리 와일드카드("my name is …")나 낱조각("좋아하", "favorite")은 실제 질문을 삼킨다.
 * 호칭은 학생 이름(언어판 name) 그대로, ko 는 아/야/이 를 붙일 수 있다. 이름이 비면 호칭 패턴은 없다. 서버 상수, MOCK 도 이것을 쓴다.
 */
export const SOCIAL_PHRASES: Record<Lang, string[]> = {
  ko: ['안녕하세요', '안녕', '반가워요', '반가워', '반갑습니다',
    '(?:오늘 )?기분(?:은|이)? 어때(?:요)?', '잘 지냈(?:어|어요|니)',
    '선생님이에요', '선생님이야', '선생님입니다',
    '(?:네 |너 )?이름이 뭐(?:야|니|예요|에요)', '몇 학년(?:이야|이니|이에요)', '취미가 뭐(?:야|니|예요|에요)',
    '좋아하는 (?:게|거) 뭐(?:야|니|예요|에요)', '(?:강아지|고양이|거북이|반려동물) 키워(?:요)?'],
  en: ['hi', 'hello', 'hey', 'nice to meet you(?: too)?',
    'how are you(?: doing)?(?: today)?', "how's it going",
    "i'm your teacher", 'i am your teacher',
    "what(?:'s| is) your name", 'what grade are you in', "what(?:'s| is) your hobby", 'what are your hobbies',
    "what(?:'s| is) your favorite (?:color|food|animal|sport)", 'do you have (?:a pet|pets|a dog|a cat|a turtle)', 'do you like (?:soccer|tennis|baseball)'],
};
// 이모지의 첫 글자(u 플래그). 정규식에서는 한 글자 lookahead 로만 쓴다: JavaScriptCore 는 u 플래그에서 아스트랄 문자 위의 반복(EMO+)을
// 되돌릴 때 길이의 제곱 시간이 든다(20만 자에 3초, T155-I4 측정). 이모지 묶음은 코드 포인트를 한 번 훑어 본다(emojiClusterEnd·emojiRunEnds).
const EMO = '\\p{Extended_Pictographic}';
const PICTO = new RegExp(`^${EMO}$`, 'u');
/** 이모지 묶음의 글자: 그림 문자와 그에 붙는 ZWJ(U+200D)·변형 선택자(U+FE0F)·피부색 수식자(U+1F3FB–1F3FF). 인사·도움 요청 판정이 같이 쓴다. */
const emojiPart = (ch: string) => { const c = ch.codePointAt(0) ?? 0; return c === 0x200d || c === 0xfe0f || (c >= 0x1f3fb && c <= 0x1f3ff) || PICTO.test(ch); };
/** i 에서 그림 문자로 시작하는 이모지 묶음(emojiPart 가 이어지는 동안)이 끝나는 자리. i 가 그림 문자가 아니면 i 그대로. */
function emojiClusterEnd(t: string, i: number): number {
  const at = (k: number) => String.fromCodePoint(t.codePointAt(k) ?? 0);
  if (i >= t.length || !PICTO.test(at(i))) return i;
  while (i < t.length) { const ch = at(i); if (!emojiPart(ch)) break; i += ch.length; }
  return i;
}
const SEP = '[\\s.!?,…~]+';
// ko 구절 끝 경계는 구분자·이모지 첫 글자·끝(#179: 안녕👋). en 은 낱말 글자가 아니면 되므로 이모지가 이미 들어간다.
const END: Record<Lang, string> = { ko: `(?=[\\s.!?,…~]|${EMO}|$)`, en: "(?![\\p{L}\\p{N}'])" };
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 전각·한중일 문장부호는 반각과 같은 뜻으로 읽는다(#179). */
const FULLWIDTH: Record<string, string> = { '？': '?', '！': '!', '，': ',', '、': ',', '．': '.', '。': '.', '～': '~', '〜': '~' };
/** 입력과 학생 이름을 같은 방식으로 맞춘다: 전각 문장부호는 반각, 공백 묶음은 한 칸(구절 안의 겹공백·탭·줄바꿈), en 은 소문자·’→'. */
const normalize = (s: string, lang: Lang) => { const t = s.replace(/[？！，、．。～〜]/g, c => FULLWIDTH[c]).replace(/\s+/g, ' ').trim(); return lang === 'en' ? t.toLowerCase().replace(/’/g, "'") : t; };
export function isGreetingOnly(text: string, lang: Lang, name: string): boolean {
  const t = normalize(text, lang), n = normalize(name, lang);
  const vocative = n ? [escapeRe(n) + (lang === 'ko' ? '(?:아|야|이)?' : '')] : [];
  const re = new RegExp(`(${SEP})|(?:${[...SOCIAL_PHRASES[lang], ...vocative].join('|')})${END[lang]}`, 'uy');
  let social = false;
  while (re.lastIndex < t.length) {
    const e = emojiClusterEnd(t, re.lastIndex);   // 이모지 묶음은 구분자(#179). 정규식 반복 대신 코드 포인트로 훑는다
    if (e > re.lastIndex) { re.lastIndex = e; continue; }
    const m = re.exec(t);
    if (!m) return false;
    if (!m[1]) social = true;
  }
  return social;
}

/**
 * 도움 요청(#155, GLOSSARY "도움 요청"): 예비교사가 멘토에게 자기가 할 발문·도움·힌트를 달라고 하는 요청 꼴이 발화 어딘가에 있을 때만.
 * "도와"·"힌트"·"help"·"hint" 같은 낱말만 있는 말(학생에게 돕겠다·힌트를 주겠다는 말, 학생에게 묻는 말)은 보통 턴이다.
 * 시나리오 데이터가 아니라 서버 상수(ADR-0002): 실 모드·MOCK_LLM=1·클라이언트 목이 같은 판정을 쓴다. 닫힌 목록: 꼴마다 끝이 완결된 요청
 * 어미("주실 수 있나요", "물어보면 좋을까요")나 낱말 경계로 끝나고, 열린 어간("주시"→주시면, "물어보면"→물어보면 대답해)이나 잘린 낱말
 * ("question"→questionnaire)로 끝나지 않는다. ko 는 꼴마다 완결 어미 뒤에 경계(END.ko: 구분자·이모지·끝)가 와야 한다: "물어볼지 모르겠으면", "좋을지 네가",
 * "도와주세요라고" 같은 종속·인용 조각은 아니다. 맨 "help"("please help", "help, please")는 발화 처음이나 .!?…+공백 뒤에서 시작해
 * .!?…(+공백·끝·이모지)나 발화 끝에서 끝나는 한 문장일 때만. 바로 이모지가 오면 그 이모지 묶음(공백 포함) 뒤가 발화 끝이나 .!?…(+공백·끝)일
 * 때만이다(emojiRunEnds). "Please help 🙏 your friend" 는 아니다. ko 요청 어미 뒤에는 이모지가 바로 붙어도 된다(도와줘🙏).
 * lookbehind 없음(#135). 입력은 isGreetingOnly 와 같이 맞춘 뒤 본다(전각 문장부호→반각, en 은 소문자·’→').
 * 요청 꼴 그대로 학생에게 하는 말("친구 좀 도와줘.", "Can you help me with the drawing?")은 정규식으로 가를 수 없어 도움 요청으로 남는다.
 */
const KO_GIVE = '주(?:세요|십시오|시겠어요|시겠습니까|실 수 있(?:나요|을까요|어요|습니까))';   // 도와·힌트 뒤 존댓말 요청
const KO_PLEASE = '부탁(?:해요|해|드려요|드립니다|합니다)';
const KO_DUNNO = '모르겠(?:어요|습니다|어)';   // "…할지 모르겠어요": 할지·좋을지는 이 꼬리와 함께일 때만 요청이다
const KO_MUST = `(?:할까요|하나요|해요|돼요|될까요|할지 ${KO_DUNNO})`, KO_GOOD = `(?:좋을까요|좋아요|될까요|돼요|좋을지 ${KO_DUNNO})`;
const BARE_HELP = '(?:^|[.!?…] )(?:please )?help(?:,? please)?';
const HELP_FORMS: Record<Lang, string[]> = {
  ko: [`도와 ?${KO_GIVE}`, '도와 ?줘(?:요)?',
    `힌트 ?(?:좀 |(?:를|을)(?: 좀)? )?(?:${KO_GIVE}|${KO_PLEASE}|줘(?:요)?|줄래(?:요)?)`,
    `(?:어떻게|뭐라고) 물어(?:(?:봐야|야) ${KO_MUST}|보면 ${KO_GOOD}|볼까요|볼지 ${KO_DUNNO})`,
    `어떤 질문을 (?:(?:해야|던져야) ${KO_MUST}|(?:하면|던지면) ${KO_GOOD}|할까요|던질까요)`,
    `질문 추천(?: 좀)?(?: ${KO_PLEASE}| ?해 ?주세요| ?해 ?줘(?:요)?)`].map(f => `(?:${f})${END.ko}`),
  en: [`${BARE_HELP}(?: ?[.!?…]+(?= |$| ?${EMO})|$)`, '\\bhelp me(?: out| please| here)?(?: ?[.!?…]|$)', '\\bhelp me with\\b', '\\bi need (?:some |a little |your )?help\\b',
    '\\b(?:can|could|may) i (?:get|have) (?:a|another|some) hint\\b', '\\bgive me (?:a|another|some) hint\\b', "\\bi(?: need| want| would like|'d like) (?:a|another|some) hint\\b",
    '\\bwhat should i ask\\b(?! you\\b)', '\\bwhich question (?:should i|can i|could i|do i|would (?:work|be|help))\\b', '\\bsuggest a question\\b'],
};
const HELP_FORM_RE: Record<Lang, RegExp> = { ko: new RegExp(HELP_FORMS.ko.join('|'), 'u'), en: new RegExp(HELP_FORMS.en.join('|'), 'u') };
/** 맨 help 바로 뒤(공백 하나는 허용)에 이모지가 오는 자리. 맞을 때마다 emojiRunEnds 로 이모지 묶음 뒤를 본다. */
const BARE_HELP_EMO_RE = new RegExp(`${BARE_HELP} ?(?=${EMO})`, 'gu');
/** i 부터 이모지·공백 묶음을 코드 포인트마다 한 번 훑고, 그 뒤가 발화 끝이거나 .!?… 묶음 + (공백|끝)이면 true. 반복 정규식을 쓰지 않는다(JSC). */
function emojiRunEnds(t: string, i: number): boolean {
  while (i < t.length) { const ch = String.fromCodePoint(t.codePointAt(i) ?? 0); if (ch !== ' ' && !emojiPart(ch)) break; i += ch.length; }
  let j = i;
  while (j < t.length && '.!?…'.includes(t[j])) j++;
  return j === t.length || (j > i && t[j] === ' ');
}
export function isHelpRequest(text: string, lang: Lang): boolean {
  const t = normalize(text, lang);
  if (HELP_FORM_RE[lang].test(t)) return true;
  if (lang !== 'en') return false;
  // 맨 help 자리는 서로 겹치지 않고(.!?…+공백 뒤에서만 시작), 훑는 이모지 묶음도 자리마다 따로라 전체가 길이에 비례한다.
  for (const m of t.matchAll(BARE_HELP_EMO_RE)) if (emojiRunEnds(t, m.index + m[0].length)) return true;
  return false;
}

/** 목업 kwTest: 정규식으로 해석되지 않으면 부분 문자열. */
export function kwTest(kw: string, m: string): boolean {
  try { return new RegExp(kw, 'i').test(m); } catch { return m.toLowerCase().includes(kw.toLowerCase()); }
}
/** 쓸 수 있는 교정 키워드(#159): 공백뿐이 아니고, kwTest 로 '' 에도 ' ' 에도 맞지 않는다(빈 대안이면 모든 발화에 맞는다). 검수 c2 와 judgeTurn 이 같이 쓴다. */
export const usableKw = (kw: string): boolean => !!kw.trim() && !kwTest(kw, '') && !kwTest(kw, ' ');

export type Judgement =
  | { kind: 'end' }
  | { kind: 'help'; state: SessionState }
  | { kind: 'turn'; directive: TurnDirective | null; trigger: typeof TRIGGER.takingOver | typeof TRIGGER.goal | null; state: SessionState };

/**
 * 한 턴의 서버 판정(ADR-0002 순서 1→6). cls 는 분석 챗봇 결과(분류 기준이 없으면 null). 입력 state 를 바꾸지 않는다.
 * analysisHelp(#156) = 분석 출력의 help_request. 도움 요청 = 닫힌 목록 또는 이 값: 목록의 참을 뒤집지 못한다.
 */
export function judgeTurn(text: string, lang: Lang, cls: Classification | null, lines: StudentLines, prev: SessionState, analysisHelp = false): Judgement {
  const t = text.trim();
  if (isEndSession(t)) return { kind: 'end' };
  const state: SessionState = { ...prev, mis: [...prev.mis], counts: { ...prev.counts } };
  if (cls) state.counts[cls.leverage] = (state.counts[cls.leverage] ?? 0) + 1;
  if (isHelpRequest(t, lang) || analysisHelp) return { kind: 'help', state };
  if (state.goalReached) return { kind: 'turn', directive: null, trigger: null, state };
  if (cls?.leverage === LEVERAGE.takingOver) {
    const n = state.takeOverCount++;
    return { kind: 'turn', directive: { kind: 'confused', text: lines.confused[n % lines.confused.length] }, trigger: TRIGGER.takingOver, state };
  }
  const idx = lines.misconceptions.findIndex((mi, i) => state.mis[i] < 2 && usableKw(mi.kw) && kwTest(mi.kw, t));
  // 교정 키워드가 없고 인사만 있으면 greet 지시(#100): 정적 템플릿 규칙만으로는 모델이 인사 턴에 결론을 꺼낸다.
  if (idx < 0) return { kind: 'turn', directive: isGreetingOnly(t, lang, lines.name) ? { kind: 'greet', text: '' } : null, trigger: null, state };
  const n = ++state.mis[idx], mi = lines.misconceptions[idx];
  if (n === 1) return { kind: 'turn', directive: { kind: 'hesitation', text: mi.h }, trigger: null, state };
  // 아하 턴 지시는 aha 한 줄(#68): c 를 겹쳐 넣으면 학생이 두 문장을 나눠 잇는다. aha 가 비면 마지막 c 가 대신한다.
  if (state.mis.every(x => x >= 2)) { state.goalReached = true; return { kind: 'turn', directive: { kind: 'aha', text: lines.aha.trim() ? lines.aha : mi.c }, trigger: TRIGGER.goal, state }; }
  return { kind: 'turn', directive: { kind: 'correction', text: mi.c }, trigger: null, state };
}

/** 학생이 이미 고쳐 생각한 것(#204, 그림 입력): 교정된(카운터 2) 오개념의 c 를 목록 순서로, 도달했으면 aha 까지. 공백뿐인 것은 뺀다. */
export const correctedIdeas = (lines: StudentLines, state: SessionState): string[] =>
  [...lines.misconceptions.filter((_, i) => state.mis[i] >= 2).map(m => m.c), ...(state.goalReached ? [lines.aha] : [])].filter(s => s.trim());

/** 끌어내기·확장 발문(good)과 Taking Over(bad) 횟수. 판정과 MOCK 리포트 문장이 같은 셈을 쓴다. */
export const tally = (c: Record<string, number>) => ({ good: (c[LEVERAGE.eliciting] ?? 0) + (c[LEVERAGE.extending] ?? 0), bad: c[LEVERAGE.takingOver] ?? 0 });

/** 세션 종료 판정(목업 engineEnd)과 요약 호출 입력. 판정은 받은 값 그대로 셈한다. 돌려주는 names·counts 에서는 Other 를 뺀다(#229, inSummary): 요약은 받지 않은 분류를 평가할 수 없다. 리포트 전체 스키마는 티켓 14. */
export function reportInput(names: string[], counts: Record<string, number>): ReportInput {
  const { good, bad } = tally(counts);
  const std = names.some(n => (Object.values(LEVERAGE) as string[]).includes(n));
  const verdict = !std ? 'dist' : good === 0 && bad === 0 ? 'none' : bad === 0 ? 'clean' : bad > good ? 'heavy' : 'mixed';
  return { names: names.filter(inSummary), counts: Object.fromEntries(Object.entries(counts).filter(([name]) => inSummary(name))), verdict };
}

const RUNTIME = {
  ko: { head: 'H) 이번 턴 (서버 주입)', mis: '오개념 진행', prog: ['미교정(0/2)', '망설임(1/2)', '교정됨'], goal: (r: boolean) => `도달점: ${r ? '도달' : '미도달'}`,
    dir: (t: string) => `이번 턴 지시: 반드시 다음 취지로, 네 말투로 답하십시오 — "${t}"`, none: '이번 턴 지시: 없음. 현재 오개념 상태를 유지하고 질문받은 것만 답하십시오.',
    scope: { hesitation: '이번 턴 범위: 인용한 취지에서 멈추십시오. 아직 확신하지 못하는 단계이므로, 사용자가 세어 보거나 계산해 보라고 해도 그다음 계산·결론·답을 이어 말하거나 스스로 고치지 마십시오.',
      correction: '이번 턴 범위: 인용한 취지까지만 말하십시오. 아직 교정되지 않은 다른 오개념의 결론이나 최종 답으로 더 나아가지 마십시오.',
      confused: '이번 턴 범위: 인용한 취지처럼 혼란스러워하기만 하십시오. 이번 턴에는 문제를 더 풀거나 새 결론·답을 말하지 마십시오.' },
    greet: '이번 턴 지시: 인사·자기소개만 하십시오. 수학 문제의 답·풀이·결론(누가 더 많이 먹었는지 같은 비교 결과 포함)은 한 마디도 꺼내지 마십시오. 풀이는 사용자가 물을 때 처음 말합니다.',
    draw: '그림: 사용자가 그림을 보여 달라고 했습니다. 네 그림(Section C) 가운데 요청받은 것이 이 대사 아래에 함께 표시될 수 있습니다. 사용자가 한 부분을 짚었으면 그 부분만, 그림 전체를 분명히 요청했으면 전체를, 그 밖에는 지금 이야기하고 있는 생각 하나만 골라 보여 주십시오. 그림을 보여 주는 것처럼 한두 문장으로 짧게 말하되, 무엇을 보여 주는지는 말로도 짚고("여기", "이거"만으로 끝내지 않습니다), 보여 주지 않는 부분은 꺼내지 마십시오(이번 턴 지시의 취지는 예외입니다). 네 그림에 없는 것을 요청받으면 새로 지어내지 말고 네 그림에서 가장 가까운 것을 보여 주십시오. 그림은 지금 네 생각 그대로이므로, 아직 바꾸지 않은 생각은 그림에서도 바꾸지 마십시오. 그림을 보여 줄 수 없다고 말하지 마십시오.' },
  en: { head: 'H) This turn (server-injected)', mis: 'Misconceptions', prog: ['uncorrected (0/2)', 'hesitating (1/2)', 'corrected'], goal: (r: boolean) => `Goal: ${r ? 'reached' : 'not reached'}`,
    dir: (t: string) => `This turn: you must answer with exactly this gist, in your own voice — "${t}"`, none: 'This turn: none. Keep your current misconceptions and answer only what was asked.',
    scope: { hesitation: 'Scope of this turn: stop at the quoted gist. You are not sure yet, so even if the user asks you to count or calculate, do not go on to the next step, a conclusion or the answer, and do not correct yourself.',
      correction: 'Scope of this turn: say only as much as the quoted gist. Do not go on to the conclusion of another misconception that is not corrected yet, or to the final answer.',
      confused: 'Scope of this turn: only be confused, as in the quoted gist. Do not work further on the problem or give a new conclusion or answer this turn.' },
    greet: "This turn: greet back and introduce yourself briefly, nothing else. Do not mention the problem's answer, solution, or conclusion (including any comparison result). You first talk about your solution only when the user asks.",
    draw: 'Drawing: the user asked to see your drawing. The part of your drawing (Section C) that was asked for may be displayed under this line. If the user pointed at one part, show only that part; if the user clearly asked for the whole drawing, show all of it; otherwise pick the one idea you are talking about now and show only that. Speak as if you are showing it, in one or two short sentences, still say in words what you are showing (do not rely on "here" or "this" alone), and do not bring up the parts you are not showing (the gist of this turn\'s directive is the exception). If you are asked for something your drawing does not have, do not make it up: show the closest thing in your drawing. The drawing is your thinking as it is now, so do not change in the drawing an idea you have not changed yet. Do not say that you cannot show it.' },
};

/**
 * ADR-0002 런타임 블록. 학생 system 뒤에 호출마다 덧붙인다. 망설임·교정·혼란 지시(#182)는 지시 줄 바로 뒤에 종류별 범위 한 줄:
 * 인용한 취지에서 멈추고 그다음 교정·답으로 앞서 나가지 않는다. showDrawing(#118) = 이번 턴에 그림을 그리기로 했다(생성은 학생 대사 뒤, #204): 맨 뒤에 그림 한 줄.
 */
export function runtimeBlock(state: SessionState, directive: TurnDirective | null, lang: Lang, showDrawing = false): string {
  const L = RUNTIME[lang], bar = '========================================================';
  const prog = state.mis.map((n, i) => `${i + 1}) ${L.prog[n >= 2 ? 2 : n === 1 ? 1 : 0]}`).join('  ');
  const kind = directive?.kind, scope = kind === 'hesitation' || kind === 'correction' || kind === 'confused' ? `${L.scope[kind]}\n` : '';
  return `\n${bar}\n${L.head}\n${bar}\n${L.mis}: ${prog}\n${L.goal(state.goalReached)}\n${!directive ? L.none : directive.kind === 'greet' ? L.greet : L.dir(directive.text)}\n${scope}${showDrawing ? `${L.draw}\n` : ''}`;
}

/** 종료 리포트(D-17, 티켓 14): 분류 기준 순서의 rows(설명·발화 스냅샷) + total + 판정. 레버리지 기준이 없으면 null. summary 는 분석 챗봇 문장(실패 시 null). */
export function sessionReport(leverage: ClassificationRow[], turns: { seq: number; speaker: string; text: string; leverage: string | null }[], reached: boolean, summary: string | null): z.infer<typeof SessionReportSchema> | null {
  if (!leverage.length) return null;
  const rows = leverage.map(r => { const ts = turns.filter(t => t.speaker === 'teacher' && t.leverage === r.name).map(t => ({ seq: t.seq, text: t.text })); return { name: r.name, desc: r.desc ?? '', count: ts.length, turns: ts }; });
  const { verdict } = reportInput(rows.map(r => r.name), Object.fromEntries(rows.map(r => [r.name, r.count])));
  return { total: rows.reduce((n, r) => n + r.count, 0), reached, verdict, rows, summary };
}
