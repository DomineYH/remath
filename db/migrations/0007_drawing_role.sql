-- 0007_drawing_role.sql — 네 번째 AI 역할 drawing (#117)
--
-- 적용 전제는 0001~0006과 같다: `psql --single-transaction -v ON_ERROR_STOP=1 -f`, 맨 앞 가드, 맨 끝 schema_migrations 기록.
--
-- ai_settings 의 두 check 제약(0001 에 이름 없이 선언되어 Postgres 기본 이름)을 넓혀 role 과 key_source 에 'drawing' 을 받는다.
-- 행은 넣지 않는다: 복원(restore)은 마이그레이션 바로 뒤에 돌고 ai_settings 가 비어 있지 않으면 거부한다(server/src/cli/restore.ts).
-- drawing 행은 시드가 넣는다(빠진 역할만 넣으므로 기존 DB 에도 한 번). 그 전에 읽으면 서버가 기본값으로 채운다(admin-ai settings()).

do $$ begin
  if exists (select 1 from schema_migrations where version = '0007') then
    raise exception 'migration 0007 already applied';
  end if;
end $$;

alter table ai_settings drop constraint ai_settings_role_check;
alter table ai_settings add constraint ai_settings_role_check check (role in ('student', 'mentor', 'analysis', 'drawing'));
alter table ai_settings drop constraint ai_settings_key_source_check;
alter table ai_settings add constraint ai_settings_key_source_check check (key_source in ('own', 'student', 'mentor', 'analysis', 'drawing'));

insert into schema_migrations (version, name) values ('0007', 'drawing_role');
