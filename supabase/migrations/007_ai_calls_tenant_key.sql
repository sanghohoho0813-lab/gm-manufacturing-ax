-- (red team round 6) app.ai_calls was keyed by id alone: restoring a company's backup into a NEW company
-- (restoreTenant) would collide with the original rows. Key it per company like every other table.
-- Re-runnable: only switches the key when it is still the old single-column one.
do $$
begin
  if exists (
    select 1 from pg_constraint c
    where c.conrelid = 'app.ai_calls'::regclass and c.contype = 'p' and array_length(c.conkey, 1) = 1
  ) then
    alter table app.ai_calls drop constraint ai_calls_pkey;
    alter table app.ai_calls add primary key (tenant_id, id);
  end if;
end $$;

insert into app.schema_migrations(version) values ('007_ai_calls_tenant_key') on conflict do nothing;
