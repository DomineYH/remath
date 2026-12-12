// 그림 묘사 → 도형 스펙(#117, ADR-0005). 평문 JSON + DrawingSpec 검증. 실패하면 이유를 붙여 1회 재요청하고, 그래도 실패면 null.
// 재요청은 어댑터가 아니라 여기서 한다(분류와 같은 자리, pipeline.ts). 던지지 않는다: 실패는 결과의 failure 로 돌려주고 로그는 부른 쪽이 남긴다.
import { DrawingSpec } from '../drawing/spec.ts';
import { AdapterError, collect, type Message, type MockContext, type ProviderId } from './adapter.ts';
import type { BotCfg } from './pipeline.ts';

/** 출력 토큰 상한. 시드에서 가장 큰 gabriel(도형 85개)이 들여쓴 JSON 으로 약 3천 토큰, 도형 200개 스펙이 약 4천 토큰이라(추정) 두 배쯤 둔다. */
export const DRAWING_MAX_OUTPUT_TOKENS = 8192;

/** 로그에 넣어도 되는 값만(Q9·#89): 공급자 메시지도, 던져진 값도, 그 이름도 싣지 않는다. 이름은 자유 문자열이라 모양 검사로 안전해지지 않는다. */
export type CallFailure =
  | { reason: 'provider'; provider: ProviderId; code: string; status?: number; kind?: string }
  | { reason: 'error' };
export type DrawingFailure = { reason: 'invalid_spec' } | CallFailure;

/** 던져진 값 → CallFailure. 어댑터 오류는 공급자·코드·상태·종류만, 그 밖의 값은 이유만(그림과 종료 요약이 같이 쓴다). */
export const callFailure = (err: unknown): CallFailure => err instanceof AdapterError
  ? { reason: 'provider', provider: err.provider, code: err.code, status: err.status, kind: err.kind } : { reason: 'error' };

/** 첫 `{` 부터 마지막 `}` 까지를 읽는다(코드 펜스·앞뒤 문장 허용). 스펙, 또는 재요청에 붙일 이유. */
function parseDrawing(text: string): DrawingSpec | string {
  const open = text.indexOf('{'), close = text.lastIndexOf('}');
  if (open < 0) return 'not valid JSON';
  let j: unknown;
  try { j = JSON.parse(text.slice(open, close + 1)); } catch { return 'not valid JSON'; }
  const r = DrawingSpec.safeParse(j);
  return r.success ? r.data : r.error.issues.slice(0, 5).map(i => `${i.path.join('.')}: ${i.message}`).join('; ');
}

/** failure 는 drawing 이 null 일 때만 null 이 아니다. */
export type DrawingResult = { drawing: DrawingSpec; failure: null } | { drawing: null; failure: DrawingFailure };

/** #204 턴에서 그림을 청했을 때 묘사와 함께 보내는 것. 발화는 화자 라벨(`학생: …`/`예비교사: …`)이 붙은 글이다. */
export interface DrawingTurn {
  /** 이번 요청 앞의 최근 대화(멘토 제외). */
  conversation: string[];
  /** 이번 예비교사 문장. */
  request: string;
  /** 이번 턴의 학생 대사 전체. */
  said: string;
  /** 교정된 생각(correctedIdeas). */
  corrected: string[];
}

/** 발화·생각 하나는 늘 한 줄이다: 발화 안의 줄이 꼬리표로 읽히지 않는다. 줄 경계는 유니코드 전체(UTS #18 RL1.6)이고, \s 에는 U+0085 가 없어 따로 적는다. */
const oneLine = (s: string) => s.replace(/[\s\u0085]*[\n\v\f\r\u0085\u2028\u2029][\s\u0085]*/g, ' ').trim();
/** 그림 호출의 사용자 메시지. turn 이 없으면(미리보기) 묘사뿐이다. 빈 블록은 넣지 않는다. 꼬리표의 뜻은 그림 템플릿 A절에 있다. */
function drawingMessage(description: string, turn?: DrawingTurn): string {
  const blocks: [tag: string, lines: string[]][] = turn ? [['[CORRECTED]', turn.corrected.map(c => `- ${oneLine(c)}`)],
    ['[CONVERSATION]', turn.conversation.map(oneLine)], ['[REQUEST]', [oneLine(turn.request)]], ['[SAID]', [oneLine(turn.said)]]] : [];
  return [`[DRAWING]\n${description}`, ...blocks.filter(([, lines]) => lines.length).map(([tag, lines]) => [tag, ...lines].join('\n'))].join('\n\n');
}

/** 그림 호출 하나: 첫 메시지 → 스펙. 검증에 실패하면 이유를 붙여 1회 재요청한다. 턴·미리보기(generateDrawing)와 안내 그림(brief-drawing.ts)이 같이 쓴다. */
export async function askDrawing(p: { bot: BotCfg; system: string; signal?: AbortSignal }, content: string, context: Extract<MockContext, { role: 'drawing' }>): Promise<DrawingResult> {
  const { bot } = p, first: Message = { role: 'user', content };
  const ask = async (messages: Message[]) => (await collect(bot.provider.complete({
    system: p.system, messages, model: bot.model, ...bot.effort ? { effort: bot.effort } : {}, maxOutputTokens: DRAWING_MAX_OUTPUT_TOKENS,
    signal: p.signal, context,
  }))).text;
  try {
    const reply = await ask([first]), got = parseDrawing(reply);
    if (typeof got !== 'string') return { drawing: got, failure: null };
    // 빈 응답은 assistant 메시지로 되돌려 보낼 수 없어(공급자가 빈 내용을 거절할 수 있다) 첫 메시지만 다시 보낸다.
    const retry: Message[] = reply.trim() ? [first, { role: 'assistant', content: reply },
      { role: 'user', content: `[RETRY]\nYour reply was not a valid drawing spec: ${got}\nReply again with the corrected JSON object only.` }] : [first];
    const again = parseDrawing(await ask(retry));
    if (typeof again !== 'string') return { drawing: again, failure: null };
  } catch (err) {
    return { drawing: null, failure: callFailure(err) };
  }
  return { drawing: null, failure: { reason: 'invalid_spec' } };
}

/** turn(#204): 요청 턴의 대화·요청·학생 대사·교정된 생각. 없으면(미리보기) 묘사만 보낸다. */
export const generateDrawing = (p: {
  bot: BotCfg; system: string; description: string; slug: string | null; turn?: DrawingTurn; signal?: AbortSignal;
}): Promise<DrawingResult> => askDrawing(p, drawingMessage(p.description, p.turn), { role: 'drawing', slug: p.slug });
