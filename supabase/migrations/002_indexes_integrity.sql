-- Indexes, status validation, append-only guards, production gate and non-negative stock.

create index if not exists records_status_idx on app.records (tenant_id, collection, status);
create index if not exists records_customer_idx on app.records (tenant_id, customer_id) where customer_id is not null;
create index if not exists ledger_item_idx on app.ledger (tenant_id, item_type, item_id);
create index if not exists ledger_ref_idx on app.ledger (tenant_id, ref_id);
create index if not exists events_type_idx on app.proof_events (tenant_id, event_type, occurred_at);
create index if not exists audit_entity_idx on app.audit_log (tenant_id, entity_type, entity_id);
create index if not exists members_user_idx on app.members (user_id);

-- Allowed statuses per collection (mirror of src/domain/stateMachines.ts).
create or replace function app.valid_status(p_collection text, p_status text) returns boolean
language sql immutable as $$
  select case p_collection
    when 'requests' then p_status in ('submitted','received','in_progress','answered','closed','rejected','cancelled')
    when 'quotes' then p_status in ('draft','pending_approval','approved','sent','accepted','declined','expired','superseded','cancelled')
    when 'orders' then p_status in ('placed','confirmed','in_production','ready_to_ship','shipped','delivered','closed','cancelled')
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
    else p_status is null
  end
$$;

create or replace function app.records_guard() returns trigger language plpgsql as $$
declare
  f_status text;
begin
  new.status := new.data->>'status';
  new.customer_id := coalesce(new.data->>'customerId', null);
  if not app.valid_status(new.collection, new.status) then
    raise exception 'INVALID_STATUS % for %', new.status, new.collection using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and new.version <> old.version + 1 then
    raise exception 'STALE_VERSION' using errcode = 'serialization_failure';
  end if;
  -- PRODUCTION GATE: a work order can only be released with an APPROVED formulation.
  if new.collection = 'workOrders' and new.status = 'released' and (tg_op = 'INSERT' or old.status is distinct from 'released') then
    select status into f_status from app.records
      where tenant_id = new.tenant_id and collection = 'formulations' and id = new.data->>'formulationId';
    if f_status is distinct from 'approved' then
      raise exception 'FORMULATION_NOT_APPROVED' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists records_guard_trg on app.records;
create trigger records_guard_trg before insert or update on app.records
  for each row execute function app.records_guard();

-- Append-only tables: no UPDATE / DELETE (corrections are new reversal rows).
create or replace function app.deny_mutation() returns trigger language plpgsql as $$
begin
  raise exception 'APPEND_ONLY %', tg_table_name using errcode = 'insufficient_privilege';
end $$;

drop trigger if exists ledger_append_only on app.ledger;
create trigger ledger_append_only before update or delete on app.ledger for each row execute function app.deny_mutation();
drop trigger if exists audit_append_only on app.audit_log;
create trigger audit_append_only before update or delete on app.audit_log for each row execute function app.deny_mutation();
drop trigger if exists commands_append_only on app.commands;
create trigger commands_append_only before update or delete on app.commands for each row execute function app.deny_mutation();

-- Proof events: only the verification columns may change, and only once.
create or replace function app.proof_event_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then raise exception 'APPEND_ONLY proof_events' using errcode = 'insufficient_privilege'; end if;
  if (new.event_type, new.entity_type, new.entity_id, new.command_id, new.occurred_at, new.source, new.data)
     is distinct from (old.event_type, old.entity_type, old.entity_id, old.command_id, old.occurred_at, old.source, old.data)
     or old.verified_at is not null then
    raise exception 'APPEND_ONLY proof_events' using errcode = 'insufficient_privilege';
  end if;
  return new;
end $$;
drop trigger if exists proof_events_guard on app.proof_events;
create trigger proof_events_guard before update or delete on app.proof_events for each row execute function app.proof_event_guard();

-- Non-negative stock: checked at COMMIT for every item touched in the transaction.
create or replace function app.ledger_nonnegative() returns trigger language plpgsql as $$
declare
  on_hand bigint;
  reserved bigint;
begin
  select coalesce(sum(on_hand_delta),0), coalesce(sum(reserved_delta),0) into on_hand, reserved
    from app.ledger where tenant_id = new.tenant_id and item_type = new.item_type and item_id = new.item_id;
  if on_hand < 0 then raise exception 'NEGATIVE_STOCK %', new.item_id using errcode = 'check_violation'; end if;
  if reserved < 0 then raise exception 'NEGATIVE_RESERVATION %', new.item_id using errcode = 'check_violation'; end if;
  -- per-LOT on-hand can never go negative either (FIFO / shipment lots)
  if new.on_hand_delta < 0 and new.lot_no <> '-' then
    select coalesce(sum(on_hand_delta),0) into on_hand from app.ledger
      where tenant_id = new.tenant_id and item_type = new.item_type and item_id = new.item_id and lot_no = new.lot_no;
    if on_hand < 0 then raise exception 'NEGATIVE_STOCK % lot %', new.item_id, new.lot_no using errcode = 'check_violation'; end if;
  end if;
  return null;
end $$;
drop trigger if exists ledger_nonnegative_trg on app.ledger;
create constraint trigger ledger_nonnegative_trg after insert on app.ledger
  deferrable initially deferred for each row execute function app.ledger_nonnegative();

insert into app.schema_migrations(version) values ('002_indexes_integrity') on conflict do nothing;
