// 그림 묘사 → 도형 스펙(#117, ADR-0005). 평문 JSON + DrawingSpec 검증. 실패하면 이유를 붙여 1회 재요청하고, 그래도 실패면 null.
// 재요청은 어댑터가 아니라 여기서 한다(분류와 같은 자리, pipeline.ts). 던지지 않는다: 실패는 결과의 failure 로 돌려주고 로그는 부른 쪽이 남긴다.
import { DrawingSpec } from '../drawing/spec.ts';
import { AdapterError, collect, type Message, type ProviderId } from './adapter.ts';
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

/** conversation(#118 턴): 최근 대화. 없으면(미리보기) 묘사만 보낸다. */
export async function generateDrawing(p: {
  bot: BotCfg; system: string; description: string; slug: string | null; conversation?: string; signal?: AbortSignal;
}): Promise<DrawingResult> {
  const { bot } = p, first: Message = { role: 'user', content: `[DRAWING]\n${p.description}${p.conversation ? `\n\n[CONVERSATION]\n${p.conversation}` : ''}` };
  const ask = async (messages: Message[]) => (await collect(bot.provider.complete({
    system: p.system, messages, model: bot.model, ...bot.effort ? { effort: bot.effort } : {}, maxOutputTokens: DRAWING_MAX_OUTPUT_TOKENS,
    signal: p.signal, context: { role: 'drawing', slug: p.slug },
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
