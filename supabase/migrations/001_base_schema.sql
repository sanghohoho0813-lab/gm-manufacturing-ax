-- GM MANUFACTURING INTELLIGENCE — LIVE schema (Postgres 15+/Supabase compatible)
-- Re-runnable: every statement is idempotent. No demo data is ever inserted in LIVE.
-- Access model: browsers NEVER query these tables. Only the server (DATABASE_URL role) reads/writes;
-- RLS is enabled with no policies so anon/authenticated API keys see nothing (see 003_rls.sql).

create extension if not exists pgcrypto;
create schema if not exists app;

create table if not exists app.schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

create table if not exists app.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  type text not null check (type in ('materials_rnd', 'general_mfg')),
  company_name text not null check (length(company_name) between 1 and 120),
  settings jsonb not null,
  revision bigint not null default 0 check (revision >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists app.members (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  member_id text not null,
  user_id uuid not null,
  role text not null check (role in ('owner','manager','sales','researcher','production','quality','purchasing','customer')),
  customer_id text,
  name text not null,
  title text not null default '',
  can_approve boolean not null default false,
  status text not null default 'active' check (status in ('active','suspended')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, member_id),
  unique (tenant_id, user_id),
  -- external customer users are always bound to exactly one customer account; staff never are
  check ((role = 'customer') = (customer_id is not null))
);

-- Generic versioned entity store. One row per entity; `data` holds the full domain object.
create table if not exists app.records (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  collection text not null check (collection in (
    'customers','materials','priceChanges','products','formulations','projects','experiments',
    'requests','quotes','orders','workOrders','stepRecords','inspections','shipments','samples',
    'purchaseOrders','tasks','recommendations')),
  id text not null check (length(id) between 1 and 80),
  version integer not null check (version > 0),
  status text,
  customer_id text,
  data jsonb not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (tenant_id, collection, id),
  check (data->>'id' = id),
  check ((data->>'version')::int = version),
  check (data->>'tenantId' = tenant_id::text)
);

-- Append-only stock ledger: on-hand / reserved are ALWAYS derived from this table.
create table if not exists app.ledger (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  id text not null,
  item_type text not null check (item_type in ('material','product')),
  item_id text not null,
  lot_no text not null,
  kind text not null check (kind in ('receipt','issue','reserve','unreserve','adjust','scrap','fg_receipt','ship','reversal')),
  on_hand_delta bigint not null,
  reserved_delta bigint not null,
  unit_price bigint not null check (unit_price >= 0),
  ref_type text not null,
  ref_id text not null,
  occurred_at timestamptz not null,
  created_by text not null,
  command_id text not null,
  reversal_of text,
  note text not null default '',
  source text not null check (source in ('demo_seed','demo_action','test','practice','migrated','live')),
  primary key (tenant_id, id),
  check (not (kind = 'receipt' and on_hand_delta <= 0)),
  check (not (kind in ('issue','scrap','ship') and on_hand_delta >= 0))
);

create table if not exists app.proof_events (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  id text not null,
  event_type text not null,
  entity_type text not null,
  entity_id text not null,
  command_id text not null,
  occurred_at timestamptz not null,
  source text not null check (source in ('demo_seed','demo_action','test','practice','migrated','live')),
  data jsonb not null,
  verified_by text,
  verified_at timestamptz,
  primary key (tenant_id, id)
);

create table if not exists app.audit_log (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  id text not null,
  at timestamptz not null,
  actor_id text not null,
  command_id text not null,
  command_type text not null,
  entity_type text not null,
  entity_id text not null,
  data jsonb not null,
  primary key (tenant_id, id)
);

-- Idempotency registry: one row per accepted command id per tenant.
create table if not exists app.commands (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  command_id text not null check (command_id ~ '^[A-Za-z0-9_-]{8,80}$'),
  type text not null,
  payload_hash text not null check (length(payload_hash) = 64),
  actor_id text not null,
  at timestamptz not null,
  result jsonb,
  primary key (tenant_id, command_id)
);

create table if not exists app.counters (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  key text not null,
  value bigint not null check (value >= 0),
  primary key (tenant_id, key)
);

-- Private file metadata (bytes live in a private storage bucket; access via short-lived signed URLs).
create table if not exists app.files (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  id text not null,
  owner_customer_id text,
  entity_type text not null,
  entity_id text not null,
  storage_path text not null,
  name text not null,
  size bigint not null check (size between 0 and 20000000),
  mime text not null,
  created_by text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, id)
);

-- One-time first setup guard.
create table if not exists app.setup_state (
  singleton boolean primary key default true check (singleton),
  completed_at timestamptz not null,
  tenant_id uuid not null references app.tenants(id)
);

insert into app.schema_migrations(version) values ('001_base_schema') on conflict do nothing;
