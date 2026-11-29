-- LIVE has NO seed data. Demo data exists only in the DEMO build (browser storage).
-- The first company and owner are created once via the protected /live/setup flow (SETUP_CODE).
insert into app.schema_migrations(version) values ('004_no_seed') on conflict do nothing;
