// 그림 생성의 서버 조각(#117·#211): drawing 역할의 봇, 실패 로그의 고정 필드, 안내 그림 한 장. 미리보기·안내 그림 라우트·시나리오 저장·채우기 CLI 가 같이 쓴다.
import { briefDrawingPrompt } from '@remath/prompts';
import type { BriefKind } from '@remath/shared';
import { generateBriefDrawing, mockProvider, type BotCfg, type BriefRequest, type DrawingFailure, type Lang } from '@remath/shared/engine';
import type { FastifyBaseLogger } from 'fastify';
import type { Deps } from './app.ts';
import { readAiRows, resolveBot, Unconfigured } from './bots.ts';

export type DrawingDeps = Pick<Deps, 'db' | 'config' | 'providersFor'>;

/** MOCK_LLM=1 은 ai_settings 를 읽지 않는다(turn.ts 와 같다). 못 쓰면 로그에 남길 고정 코드. ai_settings 읽기 실패는 던진다. */
export async function drawingBot({ db, config, providersFor }: DrawingDeps, log: FastifyBaseLogger): Promise<{ bot: BotCfg } | { code: string }> {
  if (config.env.MOCK_LLM !== '0') return { bot: { provider: mockProvider, model: 'mock', effort: null } };
  const rows = await readAiRows(db);
  try { return { bot: resolveBot(rows, 'drawing', { providersFor, secret: config.env.KEY_VAULT_SECRET! }, log) }; }   // config 가 0 이면 비밀을 이미 검증했다
  catch (err) { return { code: err instanceof Unconfigured ? err.code : 'unexpected' }; }
}

/** 로그에 넣어도 되는 값만(Q9): 공급자·코드·상태·종류. 오류 객체·오류 이름·키·공급자 메시지·글·모델 응답은 넣지 않는다. */
export const failureFields = (f: DrawingFailure) => f.reason === 'provider' ? { provider: f.provider, code: f.code, status: f.status, kind: f.kind }
  : { code: f.reason === 'invalid_spec' ? 'invalid_spec' : 'unexpected' };

/** 안내 그림 실패 1줄. kind 는 그림의 종류이고, 공급자의 오류 종류는 kind_of_error 다. */
export const warnBrief = (log: FastifyBaseLogger, at: { kind: BriefKind; lang: Lang }, { kind, ...f }: { code: string; provider?: string; status?: number; kind?: string }) =>
  log.warn({ role: 'drawing', kind: at.kind, lang: at.lang, ...f, kind_of_error: kind }, 'brief drawing failed');

/** 안내 그림 한 장. 실패는 로그 1줄 + null. 기한이 끊었으면 timeout 이다. */
export async function drawBrief(p: { bot: BotCfg; templates: DrawingDeps['config']['templates']; log: FastifyBaseLogger; signal: AbortSignal }, lang: Lang, brief: BriefRequest) {
  const { drawing, failure } = await generateBriefDrawing({ bot: p.bot, system: briefDrawingPrompt(brief.kind, lang, p.templates), brief, signal: p.signal });
  if (failure) warnBrief(p.log, { kind: brief.kind, lang }, (p.signal.reason as Error | undefined)?.name === 'TimeoutError' ? { code: 'timeout' } : failureFields(failure));
  return drawing;
}
