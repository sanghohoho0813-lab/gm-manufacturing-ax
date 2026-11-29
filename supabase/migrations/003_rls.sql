-- Defense in depth: even if a Supabase anon/authenticated key is used against the database,
-- no row in schema `app` is readable or writable. All access goes through the server API, which
-- authenticates the user, resolves tenant + role from app.members, and projects sensitive fields.

do $$
declare t text;
begin
  foreach t in array array['tenants','members','records','ledger','proof_events','audit_log','commands','counters','files','setup_state','schema_migrations'] loop
    execute format('alter table app.%I enable row level security', t);
  end loop;
end $$;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema app from anon';
    execute 'revoke all on all tables in schema app from anon';
  end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    execute 'revoke all on schema app from authenticated';
    execute 'revoke all on all tables in schema app from authenticated';
  end if;
end $$;
revoke all on schema app from public;
revoke all on all tables in schema app from public;

insert into app.schema_migrations(version) values ('003_rls') on conflict do nothing;
