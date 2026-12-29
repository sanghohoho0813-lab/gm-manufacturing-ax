-- B-02 files attached to customer requests (drawings, specifications, photos).
-- The request record keeps WHICH files belong to it (name, type, size, sha-256). The bytes live here, written and
-- read only by the server API after it has checked the member's right to that request. No direct client access.
create table if not exists app.attachment_blobs (
  tenant_id uuid not null references app.tenants(id) on delete cascade,
  file_id text not null check (file_id ~ '^f_[a-f0-9]{32}$'),
  owner_type text not null check (owner_type in ('request')),
  owner_id text not null check (length(owner_id) between 1 and 80),
  mime text not null check (mime in ('application/pdf','image/png','image/jpeg','image/webp','image/vnd.dwg')),
  size integer not null check (size between 1 and 3145728),
  sha256 text not null check (sha256 ~ '^[a-f0-9]{64}$'),
  content bytea not null,
  created_at timestamptz not null default now(),
  created_by text not null check (length(created_by) between 1 and 80),
  primary key (tenant_id, file_id),
  constraint attachment_blobs_size_matches check (octet_length(content) = size)
);
create index if not exists attachment_blobs_owner_idx on app.attachment_blobs (tenant_id, owner_type, owner_id);

alter table app.attachment_blobs enable row level security;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on app.attachment_blobs from anon'; end if;
  if exists (select 1 from pg_roles where rolname = 'authenticated') then execute 'revoke all on app.attachment_blobs from authenticated'; end if;
end $$;
revoke all on app.attachment_blobs from public;

insert into app.schema_migrations(version) values ('009_attachments') on conflict do nothing;
