// 관리자 — 시나리오 (E-21, G-27): 목록·상세·초안 저장·삭제·검수·게시·컴파일 전문. 목 scenarios.ts 와 같은 규칙.
import { randomUUID } from 'node:crypto';
import { checkTemplates, compileScenario } from '@remath/prompts';
import * as S from '@remath/shared';
import { waitUntil } from '@vercel/functions';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Deps, Handlers } from '../app.ts';
import { dropUnused } from '../attachments.ts';
import { audit } from '../audit.ts';
import { fillSaved, type BriefMade } from '../brief-drawings.ts';
import { must, readAll } from '../db.ts';
import { ApiFail } from '../errors.ts';
import { SCENARIO_SELECT, toAdmin, toInput, toSummary, type ScenarioDbRow } from '../projection.ts';

type Input = z.infer<typeof S.ScenarioInput>;
/** 0010 delete_scenario 의 결과. blocked = 예비교사 세션이 있어 아무것도 지우지 않음. */
type Deleted = { status: 'not_found' } | { status: 'blocked'; teacher_session_count: number; test_session_count: number }
  | { status: 'deleted'; slug: string; test_session_count: number };

/** `:id` 가 uuid 가 아니면 PostgREST 가 22P02 로 500 을 낸다: 없는 행과 같은 404. */
export const idParam = (req: FastifyRequest) => {
  const { id } = req.params as { id: string };
  if (!S.Uuid.safeParse(id).success) throw new ApiFail('not_found');
  return id;
};

export function adminScenarioHandlers(deps: Deps): Handlers {
  const { db, config } = deps;
  const templatesOk = checkTemplates(config.templates).every(t => t.ok);
  const compile = (i: Input) => compileScenario(i, i.translations[i.lang], i.lang, config.templates);
  const actor = (req: FastifyRequest) => req.auth!.user.id;
  /** 관리자 시나리오 읽기: test_sessions 별칭을 요청한 관리자의 세션으로만 거른다 → teacher_session_count(#181, projection.ts). */
  const scenarios = (req: FastifyRequest) => db.from('scenarios').select(SCENARIO_SELECT).eq('test_sessions.user_id', actor(req));
  const load = async (req: FastifyRequest, id: string) => {
    const s = must(await scenarios(req).eq('id', id).maybeSingle()) as ScenarioDbRow | null;
    if (!s) throw new ApiFail('not_found');
    return s;
  };
  /** 시나리오 행(draft + compiled_prompt null) + 번역 2행을 한 트랜잭션으로(0004). slug 가 있으면 생성. */
  const save = async (id: string, slug: string | null, b: Input) =>
    must(await db.rpc('save_scenario', { p_id: id, p_slug: slug, p_input: b })) === true;
  /** 클라이언트가 끊기면 abort. 첫 await 전에 건다(sessions.ts 의 턴과 같은 자리). */
  const goneSignal = (req: FastifyRequest, reply: FastifyReply) => {
    const ac = new AbortController();
    reply.raw.on('close', () => { if (!reply.raw.writableFinished) ac.abort(); });
    if (reply.raw.destroyed || req.raw.socket?.destroyed) ac.abort();
    return ac.signal;
  };
  const withMade = (s: ScenarioDbRow, made: BriefMade[]): ScenarioDbRow => ({ ...s, scenario_translations: s.scenario_translations.map(t =>
    ({ ...t, ...Object.fromEntries(made.filter(m => m.lang === t.lang).map(m => [`${m.kind}_drawing`, m.slot])) })) });
  /** 글이 저장된 뒤: 저장된 행의 빈 안내 그림 자리를 채우고(#211), 다시 읽은 행으로 답한다. 그림의 실패는 저장의 실패가 아니다.
   *  다시 읽지 못하면 채우기 전의 행에 이 저장이 만든 그림을 넣어 답한다: 게시가 멈춰 그 그림을 보여 주고, 다시 누르면 함께 저장된다. */
  const filled = async (req: FastifyRequest, id: string, b: Input, gone: AbortSignal) => {
    const s = await load(req, id), todo = S.briefTodo(toInput(s)).filter(S.briefSent(b));
    const made = await fillSaved(deps, req.log, id, todo, gone);
    const now = !todo.length ? s : await load(req, id).catch(err => {
      if (err instanceof ApiFail) throw err;   // 그새 삭제됐다
      req.log.warn({ code: 'unexpected' }, 'scenario reload failed');
      return withMade(s, made);
    });
    return { ...toAdmin(now), brief_drawings: S.briefOutcomes(todo, toInput(now)) };
  };
  /** 이 저장이나 삭제가 놓은 그림 파일의 정리(#215). 응답은 기다리지 않는다: 끊긴 뒤에도 끝나도록 waitUntil 에 맡긴다(sessions.ts 와 같다). */
  const dropFiles = (req: FastifyRequest, scenario_id: string, cause: 'scenario.update' | 'scenario.delete', files: string[]) => {
    if (files.length) waitUntil(dropUnused(deps, req.log, { actor_id: actor(req), scenario_id, cause }, files));
  };
  /** 지울 시나리오의 두 언어판이 가리키는 파일. 거부하지 않는다: 한 언어판이라도 읽지 못하면 파일은 모두 남고 삭제는 그대로 간다. */
  const filesOf = async (req: FastifyRequest, id: string): Promise<string[]> => {
    try {
      const rows = must(await db.from('scenario_translations').select('brief_materials').eq('scenario_id', id)) as { brief_materials: unknown }[];
      return [...new Set(rows.map(t => S.BriefMaterials.parse(t.brief_materials)).flatMap(S.filesIn))];
    } catch (err) {
      req.log.warn({ err }, 'scenario files not read before the deletion');
      return [];
    }
  };

  return {
    'GET /api/admin/scenarios': async req =>
      (await readAll<ScenarioDbRow>(() => scenarios(req).order('updated_at', { ascending: false }).order('id'))).map(toSummary),

    /** 새 시나리오는 초안, slug 는 서버가 만든다. */
    'POST /api/admin/scenarios': async (req, reply) => {
      const gone = goneSignal(req, reply), id = randomUUID(), slug = `scenario-${id.slice(0, 8)}`;
      await save(id, slug, req.body as Input);
      await audit(db, req.log, { actor_id: actor(req), action: 'scenario.create', target: id, meta: { slug } });
      reply.code(201);
      return filled(req, id, req.body as Input, gone);
    },

    'GET /api/admin/scenarios/:id': async req => toAdmin(await load(req, idParam(req))),

    /** 초안 저장 = 항상 draft + compiled_prompt null(게시본은 내려간다). updated_at 이 옮겨져 진행 중인 게시를 무효로 한다. */
    'PUT /api/admin/scenarios/:id': async (req, reply) => {
      const gone = goneSignal(req, reply), id = idParam(req), s = await load(req, id);
      if (!(await save(id, null, req.body as Input))) throw new ApiFail('not_found');
      await audit(db, req.log, { actor_id: actor(req), action: 'scenario.update', target: id, meta: { slug: s.slug } });
      dropFiles(req, id, 'scenario.update', S.droppedFiles(toInput(s), req.body as Input));
      return filled(req, id, req.body as Input, gone);
    },

    /**
     * 검사와 삭제는 0010 delete_scenario 한 번(= 한 트랜잭션)이 정한다(#181). 예비교사 기록이 있으면 409 + 두 건수(감사 없음),
     * 아니면 관리자 대화 테스트 세션(발화 cascade)과 함께 지운다(번역·그룹 할당 cascade). 그새 끼어든 세션을 on delete restrict 가
     * 막으면(PostgreSQL 18 은 23001, 17 이하는 23503) 함수 전체가 되돌려진다: 되돌린 뒤의 세션을 시나리오 id 로 다시 세어 409
     * (그새 시나리오가 없어졌으면 0건, load 처럼 404 로 바꾸지 않는다).
     */
    'DELETE /api/admin/scenarios/:id': async (req, reply) => {
      const id = idParam(req);
      const has = (session_count: number, teacher_session_count: number) =>
        new ApiFail('scenario_has_sessions', 'scenario has sessions', { session_count, teacher_session_count });
      const files = await filesOf(req, id), r = await db.rpc('delete_scenario', { p_id: id });
      const code = (r.error as { code?: string } | null)?.code;
      if (code === '23001' || code === '23503') {
        const owners = await readAll<{ user_id: string }>(() => db.from('sessions').select('user_id').eq('scenario_id', id).order('id'));
        throw has(owners.length, owners.filter(o => o.user_id !== actor(req)).length);
      }
      const out = must(r) as Deleted;
      if (out.status === 'not_found') throw new ApiFail('not_found');
      if (out.status === 'blocked') throw has(out.teacher_session_count + out.test_session_count, out.teacher_session_count);
      await audit(db, req.log, { actor_id: actor(req), action: 'scenario.delete', target: id, meta: { slug: out.slug, test_session_count: out.test_session_count } });
      dropFiles(req, id, 'scenario.delete', files);
      reply.code(204).send();
    },

    'GET /api/admin/scenarios/:id/review': async req => S.autoChecks(toInput(await load(req, idParam(req))), templatesOk),

    /**
     * 자동 점검 fail 이 있거나 확인 m1~m4 가 다 없으면 422(details = ReviewResult). 통과하면 검수한 그 판의 컴파일본으로 게시하되,
     * 읽은 뒤 저장이 끼어들었으면(updated_at 이 다름, 0004 publish_scenario) 게시하지 않고 지금 판의 검수 결과로 422.
     * 409 코드들(session_active 등)은 화면에 엉뚱한 문구를 띄우므로 review_failed 를 쓴다.
     */
    'POST /api/admin/scenarios/:id/publish': async req => {
      const id = idParam(req), s = await load(req, id), input = toInput(s), r = S.autoChecks(input, templatesOk);
      if (!r.publishable || new Set((req.body as z.infer<typeof S.PublishBody>).confirmed).size < 4) throw new ApiFail('review_failed', 'review failed', r);
      const ok = must(await db.rpc('publish_scenario', { p_id: id, p_expected_updated_at: s.updated_at, p_compiled: compile(input) }));
      if (ok !== true) throw new ApiFail('review_failed', 'scenario changed since review', S.autoChecks(toInput(await load(req, id)), templatesOk));
      await audit(db, req.log, { actor_id: actor(req), action: 'scenario.publish', target: id, meta: { slug: s.slug, lang: s.lang } });
      return toAdmin(await load(req, id));
    },

    /** 저장된 컴파일본(게시본), 없으면(초안) 그 자리에서 활성 언어판으로 컴파일. */
    'GET /api/admin/scenarios/:id/prompt': async req => { const s = await load(req, idParam(req)); return s.compiled_prompt ?? compile(toInput(s)); },
  };
}
