-- B-16 AI / quote-analysis call audit. Who called which AI function or the server quote analysis,
-- when, about which products and which QUANTITY RANGE (never exact sizes, results, prices or recipes).
-- Append-only like the audit log; only the server API (owner/manager) reads it.
create table if not exists app.ai_calls (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  id text primary key check (length(id) between 1 and 80),
  at timestamptz not null default now(),
  member_id text not null check (length(member_id) between 1 and 80),
  member_name text not null default '' check (length(member_name) <= 80),
  role text not null check (role in ('owner','manager','researcher','production','quality','sales','purchasing','customer')),
  kind text not null check (kind in ('dashboard','coach','planning','quote','quality','inventory','formulation','reply','quote_analysis','unknown')),
  product_ids text[] not null default '{}' check (cardinality(product_ids) <= 20),
  qty_buckets text[] not null default '{}' check (cardinality(qty_buckets) <= 20),
  outcome text not null check (outcome in ('ok','denied','limited','invalid','error'))
);
create index if not exists ai_calls_tenant_at_idx on app.ai_calls (tenant_id, at desc);
create index if not exists ai_calls_member_at_idx on app.ai_calls (tenant_id, member_id, at desc);

drop trigger if exists ai_calls_append_only on app.ai_calls;
create trigger ai_calls_append_only before update or delete on app.ai_calls for each row execute function app.deny_mutation();

alter table app.ai_calls enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on app.ai_calls from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on app.ai_calls from authenticated'; end if;
end $$;
revoke all on app.ai_calls from public;

insert into app.schema_migrations(version) values ('006_ai_calls') on conflict do nothing;
