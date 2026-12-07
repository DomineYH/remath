-- 0010_delete_scenario.sql — 관리자 대화 테스트만 있는 시나리오 삭제 (#181)
--
-- 적용 전제는 0001과 같다: `psql --single-transaction -v ON_ERROR_STOP=1 -f`, 맨 앞 가드, 맨 끝 schema_migrations 기록.
-- 0001–0009 뒤에 적용한다. 테이블은 바꾸지 않는다(sessions.scenario_id 는 그대로 on delete restrict).
--
-- 관리자 대화 테스트는 관리자(users.role = 'admin', users_single_admin 로 한 명)가 가진 일반 연습 세션이다. 관리자 계정은
-- 지울 수 없으므로(AUTH-5) 대화 테스트를 한 번이라도 한 시나리오는 지울 길이 없었다. delete_scenario 는 검사와 삭제를
-- 함수 하나(= rpc 한 번 = 트랜잭션 하나)에서 한다:
--   - 시나리오 행을 FOR UPDATE 로 먼저 잠근다. 없으면 {"status":"not_found"}.
--   - 예비교사(role <> 'admin') 세션과 관리자 세션을 센다. 예비교사 세션이 하나라도 있으면 아무것도 지우지 않고
--     {"status":"blocked","teacher_session_count":n,"test_session_count":m} (#10: 기록이 있으면 삭제 불가).
--   - 아니면 그 시나리오의 관리자 세션(끝냈든 진행 중이든)을 지우고(발화는 FK cascade), 실제로 지운 수를 get diagnostics 로 받아
--     시나리오를 지운다(번역·그룹 할당은 FK cascade). {"status":"deleted","slug":…,"test_session_count":m}.
--
-- 동시성(READ COMMITTED): FOR UPDATE 는 세션 INSERT 의 FK 검사가 거는 key-share 잠금과 충돌한다. 먼저 커밋된 세션 시작은
-- 뒤따르는 count 문(문장마다 새 스냅숏)이 보고 blocked 가 된다. 나중에 온 세션 시작은 이 트랜잭션을 기다린 뒤 FK 검사에서
-- 23503 으로 실패한다. 그래도 세션이 끼어들면 마지막 DELETE 가 on delete restrict 로 실패하고(PostgreSQL 18: 23001,
-- 17 이하: 23503) 두 DELETE 가 함께 되돌려진다: 서버는 둘 다 409 scenario_has_sessions 로 옮긴다.

do $$ begin
  if exists (select 1 from schema_migrations where version = '0010') then
    raise exception 'migration 0010 already applied';
  end if;
end $$;

create function delete_scenario(p_id uuid)
  returns jsonb language plpgsql volatile security invoker set search_path = public as $$
declare
  v_slug    text;
  v_teacher integer;
  v_test    integer;
begin
  select slug into v_slug from scenarios where id = p_id for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  select count(*) filter (where u.role <> 'admin'), count(*) filter (where u.role = 'admin')
    into v_teacher, v_test
    from sessions s join users u on u.id = s.user_id
   where s.scenario_id = p_id;
  if v_teacher > 0 then
    return jsonb_build_object('status', 'blocked', 'teacher_session_count', v_teacher, 'test_session_count', v_test);
  end if;
  delete from sessions s using users u
   where s.scenario_id = p_id and u.id = s.user_id and u.role = 'admin';
  get diagnostics v_test = row_count;
  delete from scenarios where id = p_id;
  return jsonb_build_object('status', 'deleted', 'slug', v_slug, 'test_session_count', v_test);
end $$;

revoke all on function delete_scenario(uuid) from public, anon, authenticated;
grant execute on function delete_scenario(uuid) to service_role;

-- Data API(PostgREST)의 스키마 캐시를 커밋 때 다시 읽게 한다(새 함수).
notify pgrst, 'reload schema';

insert into schema_migrations (version, name) values ('0010', 'delete_scenario');
