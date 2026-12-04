// 그림 미리보기 (#117): 묘사 → DrawingSpec. 저장·감사 없음. 미설정·공급자 오류·스펙 무효는 오류가 아니라 { drawing: null }.
// MOCK_LLM=1 은 ai_settings 를 읽지 않는다(turn.ts 와 같다). 실패하면 warn 1줄: 역할·공급자·코드·상태·종류·오류 이름만(Q9) — 오류 객체·키·공급자 메시지·묘사·모델 응답은 넣지 않는다.
// 예상 밖 오류(공급자 생성·생성 중)의 코드는 unexpected. ai_settings 읽기 실패는 500 그대로다.
import { drawingPrompt } from '@remath/prompts';
import type * as S from '@remath/shared';
import { generateDrawing, mockProvider, safeErrorName, type BotCfg } from '@remath/shared/engine';
import type { z } from 'zod';
import type { Deps, Handlers } from '../app.ts';
import { readAiRows, resolveBot, Unconfigured } from '../bots.ts';

export function adminDrawingHandlers({ db, config, providersFor }: Deps): Handlers {
  const live = config.env.MOCK_LLM === '0' ? { providersFor, secret: config.env.KEY_VAULT_SECRET! } : null;   // config 가 0 이면 비밀을 이미 검증했다
  return {
    'POST /api/admin/drawing/preview': async req => {
      const b = req.body as z.infer<typeof S.DrawingPreviewBody>;
      const warn = (o: Record<string, unknown>) => req.log.warn({ role: 'drawing', ...o }, 'drawing preview failed');
      let bot: BotCfg = { provider: mockProvider, model: 'mock', effort: null };
      if (live) {
        const rows = await readAiRows(db);
        try { bot = resolveBot(rows, 'drawing', live, req.log); } catch (err) {
          warn(err instanceof Unconfigured ? { code: err.code } : { code: 'unexpected', name: safeErrorName(err) });
          return { drawing: null };
        }
      }
      const { drawing, failure: f } = await generateDrawing({ bot, system: drawingPrompt(b.lang, config.templates), description: b.description, slug: b.slug ?? null,
        signal: AbortSignal.timeout(config.env.TURN_TIMEOUT_MS) });
      if (f) warn(f.reason === 'invalid_spec' ? { code: 'invalid_spec' }
        : f.reason === 'provider' ? { provider: f.provider, code: f.code, status: f.status, kind: f.kind } : { code: 'unexpected', name: f.name });
      return { drawing };
    },
  };
}
