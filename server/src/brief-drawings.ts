// 그림 생성의 서버 조각(#117·#211): drawing 역할의 봇, 실패 로그의 고정 필드, 안내 그림 한 장. 미리보기·안내 그림 라우트·시나리오 저장·채우기 CLI 가 같이 쓴다.
import { briefDrawingPrompt } from '@remath/prompts';
import type { BriefKind, briefSlot, BriefTodo } from '@remath/shared';
import { fillBriefDrawings, generateBriefDrawing, mockProvider, type BotCfg, type BriefRequest, type DrawingFailure, type Lang } from '@remath/shared/engine';
import type { FastifyBaseLogger } from 'fastify';
import type { Deps } from './app.ts';
import { readAiRows, resolveBot, Unconfigured } from './bots.ts';
import { must, type Db } from './db.ts';

/** 저장 한 번이 그림을 기다리는 상한. 네 장을 동시에 만들므로 한 장의 기한과 같다. */
const SAVE_BUDGET_MS = 120_000;

export type DrawingDeps = Pick<Deps, 'db' | 'config' | 'providersFor'>;

/** MOCK_LLM=1 은 ai_settings 를 읽지 않는다(turn.ts 와 같다). 못 쓰면 로그에 남길 고정 코드. ai_settings 읽기 실패는 던진다. */
export async function drawingBot({ db, config, providersFor }: DrawingDeps, log: FastifyBaseLogger): Promise<{ bot: BotCfg } | { code: string }> {
  if (config.env.MOCK_LLM !== '0') return { bot: { provider: mockProvider, model: 'mock', effort: null } };
  const rows = await readAiRows(db);
  try { return { bot: resolveBot(rows, 'drawing', { providersFor, secret: config.env.KEY_VAULT_SECRET! }, log) }; }   // config 가 0 이면 비밀을 이미 검증했다
  catch (err) { return { code: err instanceof Unconfigured ? err.code : 'unexpected' }; }
}

/** 안내 그림의 봇(라우트와 저장): 설정 읽기 실패도 다른 실패처럼 고정 코드로 답한다. 미리보기(#117)는 drawingBot 을 그대로 써 500 이다. */
export const briefBot = (deps: DrawingDeps, log: FastifyBaseLogger) => drawingBot(deps, log).catch(() => ({ code: 'unexpected' }));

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

/** 자리 하나를 0011 fill_brief_drawing 으로 쓴다: 비어 있고 글이 그림을 만든 글과 같을 때만. touch = 초안일 때만 쓰고 updated_at 을 옮긴다(저장), 아니면 상태를 보지 않는다(채우기 CLI). */
export const storeBrief = async (db: Db, scenarioId: string, at: { lang: Lang; kind: BriefKind }, slot: ReturnType<typeof briefSlot>, touch: boolean) =>
  must(await db.rpc('fill_brief_drawing', { p_scenario_id: scenarioId, p_lang: at.lang, p_kind: at.kind, p_slot: slot, p_touch: touch })) === true;

export type BriefMade = Pick<BriefTodo, 'lang' | 'kind'> & { slot: ReturnType<typeof briefSlot> };
/** 저장한 뒤 빈 자리를 채운다(ADR-0007). 던지지 않는다: 설정 읽기·봇·호출·쓰기의 실패는 로그만 남기고 그 자리는 빈 채로 둔다.
 *  만들어 DB 로 보낸 그림을 돌려준다. 쓰였는지 확인되지 않은 것도 있다(다시 읽지 못한 저장의 답에 쓴다). */
export async function fillSaved(deps: DrawingDeps, log: FastifyBaseLogger, scenarioId: string, todo: BriefTodo[], gone: AbortSignal): Promise<BriefMade[]> {
  const made: BriefMade[] = [];
  if (!todo.some(t => t.input.ok)) return made;
  const r = await briefBot(deps, log);
  if (!('bot' in r)) { log.warn({ role: 'drawing', code: r.code }, 'brief drawing failed'); return made; }
  const { env, templates } = deps.config, signal = AbortSignal.any([AbortSignal.timeout(Math.min(env.TURN_TIMEOUT_MS, SAVE_BUDGET_MS)), gone]);
  await fillBriefDrawings({ todo, gone, generate: (lang, brief) => drawBrief({ bot: r.bot, templates, log, signal }, lang, brief),
    write: ({ lang, kind }, slot) => {
      made.push({ lang, kind, slot });
      return storeBrief(deps.db, scenarioId, { lang, kind }, slot, true).catch(() => warnBrief(log, { lang, kind }, { code: 'unexpected' }));
    } });
  return made;
}
