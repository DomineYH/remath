-- 0008_turn_drawing.sql — 학생 발화 행에 그 턴에 보여 준 그림 (#118)
--
-- 적용 전제는 0001~0007과 같다: `psql --single-transaction -v ON_ERROR_STOP=1 -f`, 맨 앞 가드, 맨 끝 schema_migrations 기록.
--
-- turns.drawing: 예비교사가 그림을 보여 달라고 한 턴에 생성된 도형 스펙(DrawingSpec, ADR-0005). 생성에 실패했거나 요청이 없던 턴은 NULL.
-- 학생 발화 행에만, JSON 객체로만 들어간다(check). 기본값 없음: 기존 행은 NULL 이다.
-- record_turn 은 서명이 같아 create or replace 로 바꾼다(0005 의 drop 은 서명이 바뀌어서였다). p_turns 의 drawing 키가 없거나
-- JSON null 이면 NULL 로 들어간다. 그 밖의 본문은 0005 그대로다.

do $$ begin
  if exists (select 1 from schema_migrations where version = '0008') then
    raise exception 'migration 0008 already applied';
  end if;
end $$;

alter table turns add column drawing jsonb
  constraint turns_drawing_check check (drawing is null or (speaker = 'student' and jsonb_typeof(drawing) = 'object'));

create or replace function record_turn(p_session_id uuid, p_token uuid, p_timeout_ms integer, p_turns jsonb, p_progress jsonb, p_counts jsonb,
                                       p_goal_reached boolean, p_ended_at timestamptz, p_report jsonb)
  returns boolean language plpgsql volatile security invoker set search_path = public as $$
begin
  update sessions
     set progress = p_progress, counts = p_counts, goal_reached = p_goal_reached, ended_at = p_ended_at, report = p_report,
         turn_started_at = null, turn_claim = null
   where id = p_session_id and turn_claim = p_token and ended_at is null
     and turn_started_at >= clock_timestamp() - make_interval(secs => p_timeout_ms / 1000.0);
  if not found then
    return false;
  end if;
  insert into turns (session_id, seq, speaker, text, leverage, object, trigger, drawing)
    select p_session_id, t.seq, t.speaker, t.text, t.leverage, t.object, t.trigger, t.drawing
      from jsonb_to_recordset(p_turns) as t(seq integer, speaker text, text text, leverage text, object text, trigger smallint, drawing jsonb);
  return true;
end $$;

revoke all on function record_turn(uuid, uuid, integer, jsonb, jsonb, jsonb, boolean, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function record_turn(uuid, uuid, integer, jsonb, jsonb, jsonb, boolean, timestamptz, jsonb) to service_role;

insert into schema_migrations (version, name) values ('0008', 'turn_drawing');
