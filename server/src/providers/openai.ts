// OpenAI Responses API(Q10). POST /v1/responses stream, instructions = system, reasoning.effort.
import type { Provider } from '@remath/shared/engine';
import { listModels, stream, streamError, type AdapterOpts, type Done } from './call.ts';

const API = 'https://api.openai.com/v1';

interface OaResponse { model: string; status: string; incomplete_details?: { reason?: string } | null; usage?: { input_tokens: number; output_tokens: number }; error?: { message?: string } | null }

/** refused = 거절 내용만 있고 출력 글이 없었다(#157): 공급자가 막은 종료라 completed 여도 'other'. */
const done = (r: OaResponse, refused: boolean): Done => ({
  type: 'done', model: r.model,
  stopReason: refused ? 'other' : r.status === 'completed' ? 'end' : r.incomplete_details?.reason === 'max_output_tokens' ? 'length' : 'other',
  ...r.usage && { usage: { input: r.usage.input_tokens, output: r.usage.output_tokens } },
});

export function openaiProvider(key: string, o: AdapterOpts): Provider {
  const headers = { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  return {
    id: 'openai',
    complete: req => {
      // 거절 글(refusal)은 발화가 아니라 버린다. 거절이 왔고 출력 글이 없었는지만 센다.
      let refusal = false, text = false;
      return stream('openai', o, req, {
        url: `${API}/responses`, headers, key,
        body: { model: req.model, instructions: req.system, input: req.messages, stream: true, ...req.maxOutputTokens !== undefined && { max_output_tokens: req.maxOutputTokens }, ...req.effort && { reasoning: { effort: req.effort } } },
      }, ev => {
        const d = JSON.parse(ev.data);
        switch (d.type) {
          case 'response.output_text.delta': text ||= !!d.delta; return d.delta as string;
          case 'response.refusal.delta': case 'response.refusal.done': refusal = true; return;
          case 'response.completed': case 'response.incomplete': return done(d.response, refusal && !text);
          case 'response.failed': throw streamError('openai', d.response?.error?.message, d.response?.error?.code);
          case 'error': throw streamError('openai', d.message, d.code);
        }
      });
    },
    listModels: () => listModels('openai', o, { url: `${API}/models`, headers, key }, (j: { data: { id: string }[] }) => j.data.map(m => m.id)),
  };
}
