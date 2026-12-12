-- 0011_brief_drawings.sql — 언어판마다 저장하는 안내 그림 둘: 문제 그림·풀이 그림 (#211, ADR-0007)
--
-- 적용 전제는 0001~0010과 같다: `psql --single-transaction -v ON_ERROR_STOP=1 -f`, 맨 앞 가드, 맨 끝 schema_migrations 기록.
--
-- scenario_translations.problem_drawing, solution_drawing: 자리 하나의 값은 NULL(아직 없음), {spec, source}(그림 + 그 그림을 만든 글),
--   {removed: true}(관리자가 뺌) 중 하나다. check 가 객체만 받으므로 "아직 없음"은 SQL NULL 하나뿐이다. 기존 행은 NULL 이다.
--
-- scenarios_public: 0009 의 18열을 같은 순서로 두고 두 열을 끝에 붙인다. 값은 자리의 spec 뿐이라 뺀 자리와 빈 자리는 둘 다 NULL 이고,
--   그림을 만든 글(source)은 예비교사에게 나가지 않는다. with (security_invoker = true) 를 다시 적는다(빼면 replace 가 옵션을 지운다, ADR-0003 2항).
--   teacher_scenarios 는 setof scenarios_public 이라 다시 만들지 않아도 두 열을 돌려준다.
-- save_scenario: 0009 와 서명·본문이 같고 두 열만 더한다. 입력에 키가 없거나 JSON null 이면 SQL NULL 로 저장한다.
-- fill_brief_drawing: 자리가 아직 NULL 이고 지금 글이 그림을 만든 글(p_slot.source)과 같을 때만 그 자리를 쓴다. 썼는지를 돌려준다.
--   p_touch false(채우기 도구): status·compiled_prompt·scenarios.updated_at 을 건드리지 않는다.
--   p_touch true(저장 경로): 초안일 때만 쓰고 scenarios.updated_at 을 옮긴다. 그 전에 검수한 publish_scenario 는 false 가 된다(0004).
--
-- 동시성(READ COMMITTED): save_scenario 와 같은 순서(시나리오 행 → 번역 행)로 잠근다. 진행 중인 저장을 만나면 그 커밋을 기다린 뒤
-- 새 행 버전으로 조건을 다시 본다. 그래서 늦게 끝난 생성이 나중 저장의 글이나 자리를 덮어쓰지 못한다.

do $$ begin
  if exists (select 1 from schema_migrations where version = '0011') then
    raise exception 'migration 0011 already applied';
  end if;
end $$;

alter table scenario_translations
  add column problem_drawing  jsonb check (jsonb_typeof(problem_drawing) = 'object'),
  add column solution_drawing jsonb check (jsonb_typeof(solution_drawing) = 'object');

create or replace view scenarios_public with (security_invoker = true) as
  select s.id, s.slug, s.status, s.lang, s.student_prefix, s.mentor_prefix, s.grade, s.classification,
         t.name, t.description, t.problem, t.chars, t.greet, t.elicit,
         s.created_at, s.updated_at,
         t.situation, t.student_solution,
         t.problem_drawing->'spec' as problem_drawing, t.solution_drawing->'spec' as solution_drawing
    from scenarios s
    left join scenario_translations t on t.scenario_id = s.id and t.lang = s.lang;

create or replace function save_scenario(p_id uuid, p_slug text, p_input jsonb)
  returns boolean language plpgsql volatile security invoker set search_path = public as $$
declare
  l text;
  t jsonb;
begin
  if p_slug is not null then
    insert into scenarios (id, slug, status, lang, student_prefix, mentor_prefix, grade, internal, classification, compiled_prompt)
    values (p_id, p_slug, 'draft', p_input->>'lang', p_input->>'student_prefix', p_input->>'mentor_prefix', p_input->>'grade',
            p_input->'internal', p_input->'classification', null);
  else
    update scenarios
       set status = 'draft', compiled_prompt = null, lang = p_input->>'lang', student_prefix = p_input->>'student_prefix',
           mentor_prefix = p_input->>'mentor_prefix', grade = p_input->>'grade', internal = p_input->'internal', classification = p_input->'classification'
     where id = p_id;
    if not found then
      return false;
    end if;
  end if;
  foreach l in array array['ko', 'en'] loop
    t := p_input->'translations'->l;
    insert into scenario_translations (scenario_id, lang, name, description, problem, chars, greet, aha, t1, t2, t3, confused, elicit, misconceptions,
                                       situation, student_solution, problem_drawing, solution_drawing)
    values (p_id, l, t->>'name', t->>'description', t->>'problem', t->>'chars', t->>'greet', t->>'aha', t->>'t1', t->>'t2', t->>'t3',
            t->'confused', t->'elicit', t->'misconceptions', coalesce(t->>'situation', ''), coalesce(t->>'student_solution', ''),
            nullif(t->'problem_drawing', 'null'::jsonb), nullif(t->'solution_drawing', 'null'::jsonb))
    on conflict (scenario_id, lang) do update
       set name = excluded.name, description = excluded.description, problem = excluded.problem, chars = excluded.chars,
           greet = excluded.greet, aha = excluded.aha, t1 = excluded.t1, t2 = excluded.t2, t3 = excluded.t3,
           confused = excluded.confused, elicit = excluded.elicit, misconceptions = excluded.misconceptions,
           situation = excluded.situation, student_solution = excluded.student_solution,
           problem_drawing = excluded.problem_drawing, solution_drawing = excluded.solution_drawing;
  end loop;
  return true;
end $$;

create function fill_brief_drawing(p_scenario_id uuid, p_lang text, p_kind text, p_slot jsonb, p_touch boolean default false)
  returns boolean language plpgsql volatile security invoker set search_path = public as $$
declare
  written boolean;
begin
  if p_kind is null or p_kind not in ('problem', 'solution') then
    raise exception 'unknown brief drawing kind' using errcode = '22023';
  end if;
  if jsonb_typeof(p_slot->'spec') is distinct from 'object' then
    raise exception 'a brief drawing slot needs a spec object' using errcode = '22023';
  end if;
  if p_touch then
    perform 1 from scenarios where id = p_scenario_id and status = 'draft' for update;
    if not found then
      return false;
    end if;
  end if;
  if p_kind = 'problem' then
    update scenario_translations set problem_drawing = p_slot
     where scenario_id = p_scenario_id and lang = p_lang and problem_drawing is null
       and problem = p_slot->'source'->>'problem';
  else
    update scenario_translations set solution_drawing = p_slot
     where scenario_id = p_scenario_id and lang = p_lang and solution_drawing is null
       and problem = p_slot->'source'->>'problem' and student_solution = p_slot->'source'->>'student_solution';
  end if;
  written := found;
  if written and p_touch then
    update scenarios set status = status where id = p_scenario_id;   -- set_updated_at 트리거가 게시 토큰(updated_at)을 옮긴다
  end if;
  return written;
end $$;

revoke all on function save_scenario(uuid, text, jsonb)                        from public, anon, authenticated;
revoke all on function fill_brief_drawing(uuid, text, text, jsonb, boolean)    from public, anon, authenticated;
grant execute on function save_scenario(uuid, text, jsonb)                     to service_role;
grant execute on function fill_brief_drawing(uuid, text, text, jsonb, boolean) to service_role;

-- Data API(PostgREST)의 스키마 캐시를 커밋 때 다시 읽게 한다(뷰 열이 늘었고 새 함수가 생겼다).
notify pgrst, 'reload schema';

insert into schema_migrations (version, name) values ('0011', 'brief_drawings');
