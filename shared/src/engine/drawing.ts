// 그림 묘사 → 도형 스펙(#117, ADR-0005). 평문 JSON + DrawingSpec 검증. 실패하면 이유를 붙여 1회 재요청하고, 그래도 실패면 null.
// 재요청은 어댑터가 아니라 여기서 한다(분류와 같은 자리, pipeline.ts). 던지지 않는다: 실패는 결과의 failure 로 돌려주고 로그는 부른 쪽이 남긴다.
import { DrawingSpec } from '../drawing/spec.ts';
import { AdapterError, collect, type Message, type ProviderId } from './adapter.ts';
import type { BotCfg } from './pipeline.ts';

/** 출력 토큰 상한. 시드에서 가장 큰 gabriel(도형 85개)이 들여쓴 JSON 으로 약 3천 토큰, 도형 200개 스펙이 약 4천 토큰이라(추정) 두 배쯤 둔다. */
export const DRAWING_MAX_OUTPUT_TOKENS = 8192;

/** 로그에 넣어도 되는 값만(Q9·#89): 공급자 메시지도, 던져진 값 자체도 싣지 않는다. error 는 형식이 맞는 오류 이름만. */
export type DrawingFailure =
  | { reason: 'invalid_spec' }
  | { reason: 'provider'; provider: ProviderId; code: string; status?: number; kind?: string }
  | { reason: 'error'; name?: string };

/** 던져진 객체의 name(없으면 생성자 이름). 식별자 모양이 아니면 undefined: 이름 자리에 비밀이 들어 있을 수 있다. 읽다가 던지면 undefined. */
export function safeErrorName(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  let n: unknown;
  try { n = 'name' in err ? err.name : err.constructor?.name; } catch { return undefined; }
  return typeof n === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(n) ? n : undefined;
}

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

export async function generateDrawing(p: {
  bot: BotCfg; system: string; description: string; slug: string | null; signal?: AbortSignal;
}): Promise<DrawingResult> {
  const { bot } = p, first: Message = { role: 'user', content: `[DRAWING]\n${p.description}` };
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
    const name = safeErrorName(err);
    return { drawing: null, failure: err instanceof AdapterError ? { reason: 'provider', provider: err.provider, code: err.code, status: err.status, kind: err.kind }
      : name ? { reason: 'error', name } : { reason: 'error' } };
  }
  return { drawing: null, failure: { reason: 'invalid_spec' } };
}
