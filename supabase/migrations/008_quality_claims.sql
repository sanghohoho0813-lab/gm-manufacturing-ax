-- B-03 (round 6): quality claims & returns. A new entity collection 'claims' (customer-scoped like orders)
-- and its status rules — mirror of src/domain/stateMachines.ts. Re-runnable.
alter table app.records drop constraint if exists records_collection_check;
alter table app.records add constraint records_collection_check check (collection in (
  'customers','materials','priceChanges','products','formulations','projects','experiments',
  'requests','quotes','orders','workOrders','stepRecords','inspections','shipments','samples',
  'purchaseOrders','tasks','recommendations','claims'));

create or replace function app.valid_status(p_collection text, p_status text) returns boolean
language sql immutable as $$
  select case p_collection
    when 'requests' then p_status in ('submitted','received','in_progress','answered','closed','rejected','cancelled')
    when 'quotes' then p_status in ('draft','pending_approval','approved','sent','accepted','declined','expired','superseded','cancelled')
    when 'orders' then p_status in ('placed','confirmed','in_production','ready_to_ship','partially_shipped','shipped','delivered','closed','cancelled')
    when 'workOrders' then p_status in ('planned','released','in_progress','qc_hold','completed','cancelled')
    when 'inspections' then p_status in ('pending','passed','failed','dispositioned','cancelled')
    when 'shipments' then p_status in ('prepared','shipped','delivered','cancelled')
    when 'samples' then p_status in ('requested','preparing','shipped','feedback_received','cancelled')
    when 'purchaseOrders' then p_status in ('draft','ordered','received','cancelled')
    when 'formulations' then p_status in ('draft','testing','approved','rejected','retired')
    when 'experiments' then p_status in ('planned','result_entered','reviewed','cancelled')
    when 'projects' then p_status in ('intake','design','testing','approved','transferred','dropped')
    when 'tasks' then p_status in ('open','in_progress','done','cancelled')
    when 'recommendations' then p_status in ('exposed','adopted','executed','result_recorded','dismissed','deferred')
    when 'products' then p_status in ('active','development','discontinued')
    when 'claims' then p_status in ('open','investigating','closed','cancelled')
    else p_status is null
  end
$$;

insert into app.schema_migrations(version) values ('008_quality_claims') on conflict do nothing;
