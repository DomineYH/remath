// 관리자 — 시나리오 (G-34·F-31): 목록·초안 저장·삭제·검수·게시·컴파일 전문.
import { briefDrawingPrompt } from '@remath/prompts';
import { briefOutcomes, briefSent, briefStale, briefTodo, droppedFiles, materialFiles } from '@remath/shared';
import { fillBriefDrawings, generateBriefDrawing, mockProvider } from '@remath/shared/engine';
import type { Api } from '../types.ts';
import { dropUnused } from './attachments.ts';
import { audit } from './audit.ts';
import { fail, type Ctx } from './context.ts';
import type { Projection } from './projection.ts';
import type { ScenarioRow, Storage } from './store.ts';

export function scenarios(c: Ctx, p: Projection, storage: Storage) {
  const { db, now, uuid, save, who } = c;
  const { compile, review, scenario, sessionCount, teacherSessionCount, toAdmin, toSummary } = p;
  /** 서버의 저장과 같은 순서(#211): 글은 이미 저장됐고, 빈 안내 그림 자리를 채운 뒤 결과를 붙인다. 쓰기 조건은 0011 fill_brief_drawing 과 같다. */
  const filled = async (id: string, b: Parameters<typeof briefSent>[0]) => {
    const todo = briefTodo(scenario(id)).filter(briefSent(b));
    await fillBriefDrawings({ todo,
      generate: async (lang, brief) => (await generateBriefDrawing({ bot: { provider: c.o.provider ?? mockProvider, model: 'mock', effort: null }, system: briefDrawingPrompt(brief.kind, lang, c.templates), brief })).drawing,
      write: async ({ lang, kind }, slot) => {
        const s = scenario(id), t = s.translations[lang], key = `${kind}_drawing` as const;
        if (s.status !== 'draft' || t[key] !== null || briefStale(kind, slot, t)) return;
        Object.assign(t, { [key]: slot }); s.updated_at = now(); save();
      } });
    const s = scenario(id);
    return { ...toAdmin(s), brief_drawings: briefOutcomes(todo, s) };
  };
  return {
    listScenarios: async () => [...db.scenarios].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).map(toSummary),
    /** 새 시나리오는 초안, slug 는 서버가 만든다. */
    createScenario: async b => {
      const a = who('admin'), t = now(), id = uuid();
      const s: ScenarioRow = { ...b, id, slug: `scenario-${id.slice(0, 8)}`, status: 'draft', compiled_prompt: null, created_at: t, updated_at: t };
      db.scenarios.push(s); audit(db, t, { actor_id: a.id, action: 'scenario.create', target: id, meta: { slug: s.slug } }); save();
      return filled(id, b);
    },
    getScenario: async id => toAdmin(scenario(id)),
    /** 초안 저장 = 항상 draft + compiled_prompt null: 게시본은 내려간다(G-34, 사용자 스토리 52). */
    updateScenario: async (id, b) => {
      const a = who('admin'), s = scenario(id), dropped = droppedFiles(s, b);
      Object.assign(s, b, { status: 'draft', compiled_prompt: null, updated_at: now() });
      audit(db, now(), { actor_id: a.id, action: 'scenario.update', target: id, meta: { slug: s.slug } }); save();
      dropUnused(c, storage, { actor_id: a.id, scenario_id: id, cause: 'scenario.update' }, dropped);
      return filled(id, b);
    },
    /** 예비교사 기록이 있으면 409 + 두 건수(보관 상태 없음, 티켓 10·11). 아니면 관리자 대화 테스트 세션·발화와 그룹 할당을 함께 지운다(0010, #181). */
    deleteScenario: async id => {
      const a = who('admin'), s = scenario(id), session_count = sessionCount(id), teacher_session_count = teacherSessionCount(id);
      if (teacher_session_count) fail('scenario_has_sessions', 'scenario has sessions', { session_count, teacher_session_count });
      const sids = new Set(db.sessions.filter(x => x.scenario_id === id).map(x => x.id));
      db.sessions = db.sessions.filter(x => !sids.has(x.id)); db.turns = db.turns.filter(x => !sids.has(x.session_id));
      db.scenarios = db.scenarios.filter(x => x.id !== id);
      for (const g of db.groups) g.scenario_ids = g.scenario_ids.filter(x => x !== id);
      audit(db, now(), { actor_id: a.id, action: 'scenario.delete', target: id, meta: { slug: s.slug, test_session_count: sids.size } }); save();
      dropUnused(c, storage, { actor_id: a.id, scenario_id: id, cause: 'scenario.delete' }, [...materialFiles(s)]);
    },
    reviewScenario: async id => review(scenario(id)),
    /** 자동 점검 fail 이 있거나 확인 m1~m4 가 다 없으면 422(details = ReviewResult). 통과하면 게시와 같은 compileScenario 로 컴파일해 저장(F-31). */
    publishScenario: async (id, b) => {
      const a = who('admin'), s = scenario(id), r = review(s);
      if (!r.publishable || new Set(b.confirmed).size < 4) fail('review_failed', 'review failed', r);
      const t = now();
      Object.assign(s, { status: 'published', compiled_prompt: compile(s), updated_at: t });
      audit(db, t, { actor_id: a.id, action: 'scenario.publish', target: id, meta: { slug: s.slug, lang: s.lang } }); save();
      return toAdmin(s);
    },
    // 저장된 컴파일(게시본) 또는 초안을 활성 언어판으로 컴파일한 전문(F-31).
    getScenarioPrompt: async id => { const s = scenario(id); return s.compiled_prompt ?? compile(s); },
  } satisfies Partial<Api>;
}
