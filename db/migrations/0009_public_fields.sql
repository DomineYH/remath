-- 0009_public_fields.sql — 언어판마다 예비교사에게 보이는 수업 상황·학생 풀이 (#110)
--
-- 적용 전제는 0001~0008과 같다: `psql --single-transaction -v ON_ERROR_STOP=1 -f`, 맨 앞 가드, 맨 끝 schema_migrations 기록.
--
-- scenario_translations.situation(수업 상황), student_solution(학생의 초기 풀이): 관리자가 위저드에서 쓰는 공개 문구.
-- 기본값 '' 이라 기존 행은 빈 문자열이다. internal.baseline 에서 채우지 않는다(내부 설정은 예비교사 응답에 없다, ADR-0003).
-- 이제 예비교사에게 보이는 언어판 공개 문구는 name/description/problem/chars/greet/elicit/situation/student_solution 이다.
--
-- scenarios_public: 0001 의 16열을 같은 순서로 두고 두 열을 끝에 붙인다. create or replace view 는 열을 끝에만 더할 수 있다.
--   with (security_invoker = true) 를 다시 적는다: 빼면 replace 가 옵션을 지워 뷰가 소유자 권한으로 돈다(ADR-0003 2항).
--   teacher_scenarios 는 setof scenarios_public 이라 다시 만들지 않아도 두 열을 돌려준다.
-- save_scenario: 0004 와 서명·본문이 같고 두 열만 더한다. 입력에 키가 없으면(이 열을 모르는 서버) '' 로 저장한다.

do $$ begin
  if exists (select 1 from schema_migrations where version = '0009') then
    raise exception 'migration 0009 already applied';
  end if;
end $$;

alter table scenario_translations
  add column situation        text not null default '',
  add column student_solution text not null default '';

create or replace view scenarios_public with (security_invoker = true) as
  select s.id, s.slug, s.status, s.lang, s.student_prefix, s.mentor_prefix, s.grade, s.classification,
         t.name, t.description, t.problem, t.chars, t.greet, t.elicit,
         s.created_at, s.updated_at,
         t.situation, t.student_solution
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
                                       situation, student_solution)
    values (p_id, l, t->>'name', t->>'description', t->>'problem', t->>'chars', t->>'greet', t->>'aha', t->>'t1', t->>'t2', t->>'t3',
            t->'confused', t->'elicit', t->'misconceptions', coalesce(t->>'situation', ''), coalesce(t->>'student_solution', ''))
    on conflict (scenario_id, lang) do update
       set name = excluded.name, description = excluded.description, problem = excluded.problem, chars = excluded.chars,
           greet = excluded.greet, aha = excluded.aha, t1 = excluded.t1, t2 = excluded.t2, t3 = excluded.t3,
           confused = excluded.confused, elicit = excluded.elicit, misconceptions = excluded.misconceptions,
           situation = excluded.situation, student_solution = excluded.student_solution;
  end loop;
  return true;
end $$;

revoke all on function save_scenario(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function save_scenario(uuid, text, jsonb) to service_role;

-- Data API(PostgREST)의 스키마 캐시를 커밋 때 다시 읽게 한다(뷰 열이 늘었다).
notify pgrst, 'reload schema';

insert into schema_migrations (version, name) values ('0009', 'public_fields');
