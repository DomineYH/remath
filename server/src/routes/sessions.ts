// 예비교사 경로 (C-11, D-14, E-19, E-20, F-22~F-25): 학생 선택·세션 시작/복구/목록/상세·턴 SSE·종료. 세션 경로는 `any` 실, 소유자만.
import { Readable } from 'node:stream';
import { finished } from 'node:stream/promises';
import * as S from '@remath/shared';
import { waitUntil } from '@vercel/functions';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Deps, Handlers } from '../app.ts';
import { must, readAll } from '../db.ts';
import { ApiFail } from '../errors.ts';
import { SESSION_DETAIL_SELECT, SESSION_SELECT, sessionDetail, sessionRow, type SessionDbRow } from '../projection.ts';
import { frame, withTurn } from '../turn.ts';

type Lang = z.infer<typeof S.Lang>;
export function sessionHandlers({ db, config, now, providersFor }: Deps): Handlers {
  const turnLimit = config.env.MAX_TURNS;
  const live = config.env.MOCK_LLM === '0' ? { providersFor, secret: config.env.KEY_VAULT_SECRET! } : undefined;   // config 가 0 이면 비밀을 이미 검증했다
  const turnOpts = { db, maxTurns: turnLimit, timeoutMs: config.env.TURN_TIMEOUT_MS, templates: config.templates, now, live };

  const detail = (s: SessionDbRow) => sessionDetail(s, turnLimit);
  const mine = (req: FastifyRequest, cols: string) => db.from('sessions').select(cols).eq('user_id', req.auth!.user.id);
  /** 남의 세션·없는 세션·uuid 가 아닌 id 는 모두 404(C-10, 목 sessionOf). */
  const load = async (q: ReturnType<typeof mine>) => must(await q.order('seq', { referencedTable: 'turns' }).maybeSingle()) as unknown as SessionDbRow | null;
  const sessionOf = async (req: FastifyRequest, light?: 'light'): Promise<SessionDbRow> => {
    const { id } = req.params as { id: string };
    const q = S.Uuid.safeParse(id).success ? mine(req, light ? 'id, ended_at' : SESSION_DETAIL_SELECT).eq('id', id) : null;
    const s = !q ? null : light ? must(await q.maybeSingle()) as unknown as SessionDbRow | null : await load(q);
    if (!s) throw new ApiFail('not_found', 'session not found');
    return s;
  };

  return {
    /** C-11·E-20: 시나리오는 teacher_scenarios 결과만, group_ids 는 group_members ⋈ group_scenarios 에서 따로. scenarios 원본은 읽지 않는다. */
    'GET /api/practice': async req => {
      const uid = req.auth!.user.id;
      const [scenarios, groups] = await Promise.all([
        readAll<{ id: string }>(() => db.rpc('teacher_scenarios', { p_user_id: uid }).order('name').order('id')),   // 함수의 order by name 그대로 + id
        readAll<{ id: string; name: string; group_scenarios: { scenario_id: string }[] }>(() => db.from('groups')
          .select('id, name, group_members!inner(user_id), group_scenarios(scenario_id)').eq('group_members.user_id', uid).order('created_at').order('id')),
      ]);
      return {
        groups: groups.map(g => ({ id: g.id, name: g.name })),
        scenarios: scenarios.map(s => ({ ...s, group_ids: groups.filter(g => g.group_scenarios.some(x => x.scenario_id === s.id)).map(g => g.id) })),
      };
    },
    /** 내 기록, 최신순(M-13: 예비교사 쿠키만). */
    'GET /api/sessions': async req =>
      (await readAll<SessionDbRow>(() => mine(req, `${SESSION_SELECT}, turns(speaker)`).order('started_at', { ascending: false }).order('id', { ascending: false }))).map(sessionRow),
    'GET /api/sessions/current': async req => {
      const s = await load(mine(req, SESSION_DETAIL_SELECT).is('ended_at', null));
      return s ? detail(s) : null;
    },
    'GET /api/sessions/:id': async req => detail(await sessionOf(req)),

    /**
     * 예비교사는 teacher_scenarios 에 있는 시나리오만(아니면 403, 없는 id 도 403 — 원본을 읽기 전에 거른다), 관리자는 원본으로 초안도(없으면 404).
     * 진행 중 세션은 sessions_one_active 부분 unique 가 하나만 허락한다(D-14): 위반 = 409 session_active.
     */
    'POST /api/sessions': async (req, reply) => {
      const { scenario_id } = req.body as z.infer<typeof S.StartSession>, u = req.auth!.user;
      if (u.role === 'teacher' && !(must(await db.rpc('teacher_scenarios', { p_user_id: u.id }).eq('id', scenario_id)) as unknown[]).length) throw new ApiFail('forbidden', 'scenario is not assigned to you');
      // 접근 확인 뒤 턴 파이프라인의 몫(오개념 카운터 초기값·인사 발화)만 원본에서 읽는다(ADR-0003 4항).
      const sc = must(await db.from('scenarios').select('lang, internal, scenario_translations(lang, greet)').eq('id', scenario_id).maybeSingle()) as
        { lang: Lang; internal: { misconceptions?: unknown[] }; scenario_translations: { lang: Lang; greet: string }[] } | null;
      if (!sc) throw new ApiFail('not_found', 'scenario not found');
      // 세션 행과 인사 발화(seq 1)는 rpc 한 번(0003 start_session, 한 트랜잭션): 복구·턴이 인사 없는 세션을 보지 못한다.
      const r = await db.rpc('start_session', {
        p_user_id: u.id, p_scenario_id: scenario_id, p_lang: sc.lang, p_progress: { mis: (sc.internal.misconceptions ?? []).map(() => 0) }, p_counts: {},
        p_greet: sc.scenario_translations.find(t => t.lang === sc.lang)?.greet ?? '',
      });
      if (r.error?.code === '23505') {
        const active = must(await db.from('sessions').select('id').eq('user_id', u.id).is('ended_at', null).maybeSingle()) as { id: string } | null;
        throw new ApiFail('session_active', 'a session is in progress', { session_id: active?.id });
      }
      const id = must(r) as string;
      reply.code(201);
      return detail((await load(mine(req, SESSION_DETAIL_SELECT).eq('id', id)))!);
    },

    /**
     * F-22~F-24: 검사(409·422)는 일반 오류 응답, 통과하면 text/event-stream. 끊김 감지는 첫 await(소유자 읽기) 전에 건다:
     * 끊기면 abort → 아직 안 잡았으면 잡지 않고, 잡았으면 발화 미기록 + 턴 해제(withTurn 의 finally). 스트림이 다 끝나야 withTurn 이 돌아온다.
     */
    'POST /api/sessions/:id/turns': async (req, reply) => {
      const ac = new AbortController();
      // request.raw 의 close 는 본문을 다 읽으면 바로 온다(Node 16+). 끊김은 응답 소켓 쪽에서 본다. preValidation 중에 이미 끊겼을 수도 있다.
      reply.raw.on('close', () => { if (!reply.raw.writableFinished) ac.abort(); });
      if (reply.raw.destroyed || req.raw.socket?.destroyed) ac.abort();
      const { text } = req.body as z.infer<typeof S.TurnBody>;
      const turn = withTurn({ ...turnOpts, log: req.log, signal: ac.signal }, await sessionOf(req, 'light'), text, async events => {
        const body = Readable.from((async function* () { for await (const ev of events) yield frame(ev); })());
        ac.signal.addEventListener('abort', () => body.destroy(), { once: true });
        reply.header('content-type', 'text/event-stream; charset=utf-8').header('cache-control', 'no-cache').send(body);
        await finished(body).catch(() => {});   // 끝까지 보냈거나, 끊겨 생성기 return() 까지 끝났을 때
        return reply;
      });
      // F-24: Vercel supportsCancellation 은 끊기면 인스턴스를 바로 끝낸다. withTurn 의 finally(release_turn)까지 살려 두도록 맡긴다.
      // 거부하지 않는 promise 를 넘긴다(오류는 아래 return 이 처리). Vercel 밖(dev·vitest·e2e)에서는 아무것도 하지 않는다.
      waitUntil(turn.catch(() => {}));
      return turn;
    },
    /**
     * F-25: 종료 버튼 = END SESSION 발화와 같은 함수·같은 SessionReport|null. 재열람은 sessions.report 저장본.
     * #221: 끊김을 듣지 않는다. 핸들러가 시작된 뒤에는 클라이언트가 가도 끝까지 간다: 종료를 기록하거나, 실패하면 withTurn 의 finally 가 턴을 푼다.
     */
    'POST /api/sessions/:id/end': async req => {
      const end = sessionOf(req, 'light').then(s => withTurn({ ...turnOpts, log: req.log }, s, 'END SESSION', async events => {
        for await (const ev of events) {
          if (ev.type === 'error') throw new ApiFail(ev.code === 'provider_rejected' ? 'provider_rejected' : 'provider_unavailable', ev.message);   // Q7 코드 유지(둘 다 502)
          if (ev.type === 'done' && ev.ended) return ev.report;
        }
        // 결과를 모른다(이벤트 없이 끝남): 리포트를 지어내지 않는다. 화면의 end() 는 오류를 보이고 finally 에서 GET 으로 맞춘다.
        throw new ApiFail('provider_unavailable', 'turn outcome unknown: reload');
      }));
      // #221: 끊긴 뒤 waitUntil 에 맡기지 않은 일은 Vercel 이 보장하지 않는다(문서). 첫 await 전에, 소유자 읽기부터 기록·해제까지 핸들러가 하는 일 전체를 맡긴다.
      // 거부하지 않는 promise 를 넘긴다(응답과 오류는 아래 return 이 그대로 처리). Vercel 밖(dev·vitest·e2e)에서는 아무것도 하지 않는다.
      waitUntil(end.catch(() => {}));
      return end;
    },
  };
}
