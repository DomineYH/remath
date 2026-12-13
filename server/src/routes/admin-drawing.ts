// 그림 생성 두 라우트: 미리보기(#117, 묘사 → DrawingSpec)와 안내 그림 한 장(#211, 공개 문구 → DrawingSpec). 저장·감사 없음.
// 미설정·공급자 오류·스펙 무효는 오류가 아니라 { drawing: null } 이고 warn 1줄을 남긴다(필드는 brief-drawings.ts). 예상 밖 오류(공급자 생성·생성 중)의 코드는 unexpected. ai_settings 읽기 실패는 미리보기만 500 이다.
import { drawingPrompt } from '@remath/prompts';
import type * as S from '@remath/shared';
import { generateDrawing } from '@remath/shared/engine';
import type { z } from 'zod';
import type { Deps, Handlers } from '../app.ts';
import { briefBot, drawBrief, drawingBot, failureFields, warnBrief } from '../brief-drawings.ts';

export function adminDrawingHandlers(deps: Deps): Handlers {
  const { env, templates } = deps.config;
  return {
    'POST /api/admin/drawing/preview': async req => {
      const b = req.body as z.infer<typeof S.DrawingPreviewBody>;
      const warn = (o: Record<string, unknown>) => req.log.warn({ role: 'drawing', ...o }, 'drawing preview failed');
      const r = await drawingBot(deps, req.log);
      if (!('bot' in r)) { warn(r); return { drawing: null }; }
      const { drawing, failure } = await generateDrawing({ bot: r.bot, system: drawingPrompt(b.lang, templates), description: b.description, slug: b.slug ?? null,
        signal: AbortSignal.timeout(env.TURN_TIMEOUT_MS) });
      if (failure) warn(failureFields(failure));
      return { drawing };
    },

    /** 본문 스키마가 공개 문구·고칠 점·앞 그림만 통과시킨다: 내부 설정이 모델에 갈 길이 없다(ADR-0003). */
    'POST /api/admin/drawing/brief': async req => {
      const { lang, ...brief } = req.body as z.infer<typeof S.BriefDrawingBody>;
      const r = await briefBot(deps, req.log);
      if (!('bot' in r)) { warnBrief(req.log, { kind: brief.kind, lang }, r); return { drawing: null }; }
      return { drawing: await drawBrief({ bot: r.bot, templates, log: req.log, signal: AbortSignal.timeout(env.TURN_TIMEOUT_MS) }, lang, brief) };
    },
  };
}
