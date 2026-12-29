-- B-09 Each member's screen settings (theme, text size, motion, 기본/간편 보기) follow the person to another PC or phone.
-- Conveniences only: no business data, not part of company backups. Device view stays per device (a phone and a PC
-- differ on purpose) and is never stored here. Written and read only by the server API, for the signed-in member.
create table if not exists app.member_prefs (
  tenant_id uuid not null,
  member_id text not null,
  prefs jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, member_id),
  foreign key (tenant_id, member_id) references app.members (tenant_id, member_id) on delete cascade,
  constraint member_prefs_shape check (jsonb_typeof(prefs) = 'object' and pg_column_size(prefs) <= 1024)
);

alter table app.member_prefs enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on app.member_prefs from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on app.member_prefs from authenticated'; end if;
end $$;
revoke all on app.member_prefs from public;

insert into app.schema_migrations(version) values ('010_member_prefs') on conflict do nothing;
