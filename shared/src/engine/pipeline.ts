// 턴 파이프라인 스케치: 규칙 엔진 + 어댑터를 묶어 한 턴을 만든다. 서버(2·3단계)와 1단계 클라이언트 목이 같은 함수를 쓴다.
// 이벤트 이름은 C7 의 SSE 이벤트와 같다(classification·student·mentor·trigger·done). 실제 SSE 직렬화·DB 기록은 여기 없다.
import { AdapterError, collect, type Criteria, type Effort, type Lang, type Message, type Provider, type StreamEvent } from './adapter.ts';
import { declaresHelpRequest, parseClassification, parseHelpRequest, parseShowDrawing, type Classification } from './classification.ts';
import { callFailure, generateDrawing, type CallFailure, type DrawingFailure } from './drawing.ts';
import { SessionReport } from '../api/schemas.ts';
import type { DrawingSpec } from '../drawing/spec.ts';
import { OTHER, TRIGGER, type Trigger } from '../leverage.ts';
import { correctedIdeas, HELP_LINE, isEndSession, judgeTurn, reportInput, runtimeBlock, type SessionState, type StudentLines } from './engine.ts';

export interface Compiled { student: string; analysis: string | null; mentor: string }
export interface Turn { speaker: 'teacher' | 'student' | 'mentor'; text: string }
export interface Translation extends StudentLines { greet: string; chars: string; elicit: string[]; t1: string; t2: string; t3: string }
/** 역할마다 공급자·모델·effort(Q21). effort null = 요청에서 생략(공급자 기본값). */
export interface BotCfg { provider: Provider; model: string; effort: Effort | null }
export interface Bots { student: BotCfg; analysis: BotCfg; mentor: BotCfg }
/** #118 그림 역할: 설정되지 않았으면 부른 쪽이 null 로 넘긴다(그림 없이 말로만). signal = 그림 몫: 학생 호출 앞에서 이미 끊겼으면 그림 입력이 없는 것과 같다. */
export interface DrawingInput { bot: BotCfg; system: string; description: string; slug: string | null; signal?: AbortSignal }

/** #178 종료 턴에 요약을 얻지 못한 이유. 로그에 넣어도 되는 값만(drawing.ts 와 같은 규칙): 요약 글·공급자 메시지는 싣지 않는다. */
export type SummaryFailure = { reason: 'blocked' | 'empty' | 'too_long' } | CallFailure;

export type TurnEvent =
  | { type: 'classification'; cls: Classification | null; showDrawing: boolean }
  | { type: 'student'; text: string; final: boolean }
  | { type: 'drawing'; spec: DrawingSpec }
  // 엔진 전용: SSE 로 보내지 않는다. 로그는 부른 쪽이 남긴다(drawing.ts).
  | { type: 'drawing_failed'; failure: DrawingFailure }
  // 엔진 전용: 요청 턴인데 그림을 그릴지 정할 때(학생 호출 앞) 몫(DrawingInput.signal)이 이미 끊겨 그림을 만들지 않았다.
  | { type: 'drawing_skipped' }
  // 엔진 전용(#178): 종료 턴의 요약을 쓸 수 없어 요약 없이 끝낸다. 바로 뒤에 done(ended) 이 온다. 로그는 부른 쪽이 남긴다.
  | { type: 'summary_failed'; failure: SummaryFailure }
  | { type: 'trigger'; trigger: Trigger }
  | { type: 'mentor'; text: string; final: boolean }
  | { type: 'done'; state: SessionState; ended: boolean; summary?: string };

const L = { ko: { student: '학생', teacher: '예비교사', trig: (n: number) => `[TRIGGER] 트리거 ${n} — ${['', '주도권 빼앗기', '도움 요청', '도달점 도달'][n]}` },
  en: { student: 'Student', teacher: 'Teacher', trig: (n: number) => `[TRIGGER] Trigger ${n} — ${['', 'Taking Over', 'Help request', 'Goal reached'][n]}` } };

/** 학생 호출의 messages: 멘토 발화는 예비교사에게 한 말이므로 학생 이력에서 제외한다. */
export function studentMessages(history: Turn[], text: string): Message[] {
  return [...history.filter(t => t.speaker !== 'mentor').map(t => ({ role: t.speaker === 'teacher' ? 'user' as const : 'assistant' as const, content: t.text })), { role: 'user', content: text }];
}
/** 이번 예비교사 문장까지 멘토를 뺀 최근 6발화, 한 발화에 하나(`학생: …`/`예비교사: …`). 분석·멘토·그림 입력이 같이 쓴다. */
function recentTurns(lang: Lang, history: Turn[], text: string): string[] {
  const recent = [...history.filter(t => t.speaker !== 'mentor'), { speaker: 'teacher' as const, text }].slice(-6);
  return recent.map(t => `${t.speaker === 'teacher' ? L[lang].teacher : L[lang].student}: ${t.text}`);
}
const recentLines = (lang: Lang, history: Turn[], text: string) => recentTurns(lang, history, text).join('\n');
/** #166 분석 턴 메시지에서 분류할 예비교사 발화 바로 위에 오는 줄. 분석 템플릿 B절이 이 이름을 쓴다. */
export const TURN_TARGET = '[TARGET]';
/** #166 `[TURN]`, 맥락 줄들, TURN_TARGET, 분류할 이번 예비교사 발화. */
export function analysisTurnMessage(lang: Lang, history: Turn[], text: string): Message[] {
  const recent = recentTurns(lang, history, text);
  return [{ role: 'user', content: ['[TURN]', ...recent.slice(0, -1), TURN_TARGET, ...recent.slice(-1)].join('\n') }];
}
export function mentorMessage(lang: Lang, trigger: Trigger, history: Turn[], text: string): Message[] {
  return [{ role: 'user', content: `${L[lang].trig(trigger)}\n${recentLines(lang, history, text)}` }];
}

const call = (b: BotCfg) => ({ model: b.model, ...b.effort ? { effort: b.effort } : {} });

/**
 * ADR-0004: 델타마다 지금까지의 전체를 final:false 로, 스트림이 끝나면 전체를 final:true 로 한 번.
 * #157: 공급자가 정상('end')이나 길이 상한('length')으로 끝냈고 공백 아닌 글자가 있을 때만 발화다. 막힌 종료('other': 안전 정지·거절·필터·프롬프트 차단)는
 * 글이 조금 나왔어도 거절(재시도 불가), 빈 글·공백뿐은 공급자 불가(재시도 가능). 둘 다 final:true 없이 던져 턴 실패로 끝난다(기록 없음).
 */
async function* speak<T extends 'student' | 'mentor'>(type: T, bot: BotCfg, stream: AsyncIterable<StreamEvent>) {
  let text = '', stop: Extract<StreamEvent, { type: 'done' }>['stopReason'] | undefined;
  for await (const ev of stream) { if (ev.type === 'delta') yield { type, text: text += ev.text, final: false }; else stop = ev.stopReason; }
  if (!stop) throw new AdapterError(bot.provider.id, 'no_done', 'stream ended without done event');
  if (stop === 'other') throw new AdapterError(bot.provider.id, 'provider_rejected', `${type} call blocked by the provider`);
  if (!text.trim()) throw new AdapterError(bot.provider.id, 'provider_unavailable', `${type} call ended without text`, { retryable: true });
  yield { type, text, final: true };
}

export async function* runTurn(p: { bots: Bots; compiled: Compiled; criteria: Criteria | null; tr: Translation; lang: Lang; state: SessionState; history: Turn[]; text: string; drawing?: DrawingInput | null }): AsyncGenerator<TurnEvent> {
  const { bots, compiled, criteria, tr, lang, history, text } = p;
  // 1) 분석: 기준이 없거나 종료 명령이면 호출 없음(#158: 종료 턴은 분류를 쓰지 않는다, 요약 호출만). 파싱 실패 시 1회 재요청, 그래도 실패면 Other(PRD 8절). 재요청은 어댑터가 아니라 여기.
  // show_drawing(#118)·help_request(#156)는 분류가 읽힌 응답에서만 읽는다: 그 값 때문에 재요청하지 않고, Other 로 떨어지면 false.
  // help_request 는 분석 프롬프트가 그 키를 요구할 때만 읽는다(#156 R1-01): 다시 게시하기 전 저장본은 닫힌 목록만.
  let cls: Classification | null = null, showDrawing = false, helpRequest = false;
  if (criteria && compiled.analysis && !isEndSession(text)) {
    const req = { system: compiled.analysis, messages: analysisTurnMessage(lang, history, text), ...call(bots.analysis), context: { role: 'analysis' as const, lang, purpose: 'turn' as const, teacherText: text, criteria, name: tr.name } };
    for (let i = 0; i < 2 && !cls; i++) {
      const out = (await collect(bots.analysis.provider.complete(req))).text;
      cls = parseClassification(out, criteria);
      if (cls) { showDrawing = parseShowDrawing(out); helpRequest = declaresHelpRequest(compiled.analysis) && parseHelpRequest(out); }
    }
    cls ??= { leverage: OTHER, object: criteria.object.length ? OTHER : null };
  }
  const j = judgeTurn(text, lang, cls, tr, p.state, helpRequest);   // 도움 요청 = 닫힌 목록 또는 helpRequest(#156)
  if (j.kind === 'end') {
    // #178(#14 결정): 종료는 AI 사정으로 실패하지 않는다. 요약 호출은 한 번(재시도 없음). 던지거나, 막혔거나('other'), 공백뿐이거나,
    // SessionReport.summary 의 상한을 넘으면 요약 없음: summary_failed 뒤 done. try 는 호출과 판정만 감싼다(done 은 하나).
    let summary: string | undefined, failure: SummaryFailure | null = null;
    if (criteria && compiled.analysis) {
      const report = reportInput(criteria.leverage.map(r => r.name), p.state.counts);
      try {
        const out = await collect(bots.analysis.provider.complete({ system: compiled.analysis, messages: [{ role: 'user', content: `[REPORT]\n${JSON.stringify(report)}` }], ...call(bots.analysis), context: { role: 'analysis', lang, purpose: 'report', report } }));
        failure = out.done.stopReason === 'other' ? { reason: 'blocked' } : !out.text.trim() ? { reason: 'empty' }
          : !SessionReport.shape.summary.safeParse(out.text).success ? { reason: 'too_long' } : null;
        if (!failure) summary = out.text;
      } catch (err) { failure = callFailure(err); }
    }
    if (failure) yield { type: 'summary_failed', failure };
    yield { type: 'done', state: p.state, ended: true, summary }; return;
  }
  yield { type: 'classification', cls, showDrawing: j.kind !== 'help' && showDrawing };   // 도움 요청 턴에는 그림이 없다
  // 2) 학생: 도움 요청이면 LLM 을 부르지 않고 고정 문구(그림도 없다).
  if (j.kind === 'help') yield { type: 'student', text: HELP_LINE[lang], final: true };
  else {
    // 그림(#118, #204)은 그릴지를 여기서 정하고(학생의 그림 줄이 여기에 달려 있다) 학생 final 뒤에 만든다. 학생 스트림이 던지거나 소비자가 떠나면 호출이 없다.
    // 학생이 말하는 동안 몫이 끊기면 끊긴 signal 로 불러 drawing_failed 가 된다. generateDrawing 은 거부하지 않는다.
    const d = showDrawing && !p.drawing?.signal?.aborted ? p.drawing : null;
    if (showDrawing && p.drawing && !d) yield { type: 'drawing_skipped' };
    const req = { system: compiled.student + runtimeBlock(j.state, j.directive, lang, !!d), messages: studentMessages(history, text), ...call(bots.student),
      context: { role: 'student' as const, lang, teacherText: text, leverage: cls?.leverage ?? null, directive: j.directive, goalReached: p.state.goalReached, lines: { greet: tr.greet, chars: tr.chars, elicit: tr.elicit, name: tr.name } } };
    let said = '';
    for await (const ev of speak('student', bots.student, bots.student.provider.complete(req))) { said = ev.text; yield ev; }
    if (d) {
      const recent = recentTurns(lang, history, text);
      const r = await generateDrawing({ ...d, turn: { conversation: recent.slice(0, -1), request: recent[recent.length - 1], said: `${L[lang].student}: ${said}`, corrected: correctedIdeas(tr, j.state) } });
      yield r.drawing ? { type: 'drawing', spec: r.drawing } : { type: 'drawing_failed', failure: r.failure };
    }
  }
  // 3) 멘토: 트리거 3종 모두 호출(티켓 16).
  const trigger = j.kind === 'help' ? TRIGGER.help : j.trigger;
  if (trigger) {
    yield { type: 'trigger', trigger };
    const req = { system: compiled.mentor, messages: mentorMessage(lang, trigger, history, text), ...call(bots.mentor), context: { role: 'mentor' as const, lang, trigger, lines: { t1: tr.t1, t2: tr.t2, t3: tr.t3 } } };
    yield* speak('mentor', bots.mentor, bots.mentor.provider.complete(req));
  }
  yield { type: 'done', state: j.state, ended: false };
}
