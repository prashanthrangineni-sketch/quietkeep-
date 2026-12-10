-- Restaurant part 4 of 4 (readiness item 10): the bill from the table.
--
-- Two locked database steps:
--   table_order_bill   closes the table's open order and keeps what was billed
--                      (the total and cash or UPI). The waiter's phone sends the
--                      dishes it showed; if another phone changed them since,
--                      nothing is billed.
--   table_bill_record  in ONE transaction: the sale, the stock it takes and the
--                      day's income line, and marks the order as finished
--                      (sale_id). Either all of it happens or none of it, so a
--                      bill is never half recorded. Until it has run, the table
--                      screen offers "Finish the bill".
-- The stock and income are kept the same way as a counter sale, so the
-- counter's undo can take a table bill back as well.
--
-- Safe to run twice. Needs 20261210180000 (table orders).

alter table public.business_table_orders add column if not exists bill_total numeric(14,2);
alter table public.business_table_orders add column if not exists payment_mode text;
alter table public.business_table_orders add column if not exists sale_id uuid;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'business_table_orders_payment_mode_check') then
    alter table public.business_table_orders add constraint business_table_orders_payment_mode_check
      check (payment_mode is null or payment_mode in ('cash', 'upi'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'business_table_orders_billed_check') then
    alter table public.business_table_orders add constraint business_table_orders_billed_check
      check (status <> 'billed' or (bill_total is not null and payment_mode is not null));
  end if;
end $$;
-- Bills on this table still waiting for their sale (normally none, or one for a moment).
create index if not exists business_table_orders_unfinished_idx
  on public.business_table_orders (workspace_id, table_id) where status = 'billed' and sale_id is null;

-- ── Close an open order with a bill ────────────────────────────────────────
-- Answers { status: 'billed' | 'already', order_id, table_id, total, payment_mode, sale_id }.
-- 'already': this order was billed before (a retry); its stored total and
-- payment mode are returned, whatever this call asked for.
-- p_expected_lines: the dishes the waiter saw, [{ id, quantity, unit_price }],
-- and p_expected_total their total. Both are needed to bill an open order; if
-- the dishes are now different in any way (another phone added, removed or
-- changed one), nothing is billed. Not needed for a retry of a billed order.
drop function if exists public.table_order_bill(uuid, uuid, text, uuid);
drop function if exists public.table_order_bill(uuid, uuid, text, uuid, numeric);
create or replace function public.table_order_bill(
  p_workspace_id uuid, p_order_id uuid, p_payment_mode text, p_user uuid,
  p_expected_total numeric default null, p_expected_lines jsonb default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_order record; v_total numeric; v_n int; v_seen int; v_same int;
begin
  if p_payment_mode is null or p_payment_mode not in ('cash', 'upi') then
    raise exception 'payment_mode_invalid' using errcode = 'P0001';
  end if;
  select id, table_id into v_order from business_table_orders where id = p_order_id and workspace_id = p_workspace_id;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  -- The table first, as every order change does: no dish can be added or
  -- changed on this order while it is being billed.
  perform 1 from business_tables where id = v_order.table_id for update;
  select id, table_id, status, bill_total, payment_mode, sale_id into v_order from business_table_orders where id = p_order_id;

  if v_order.status = 'billed' then
    return jsonb_build_object('status', 'already', 'order_id', v_order.id, 'table_id', v_order.table_id,
      'total', v_order.bill_total, 'payment_mode', v_order.payment_mode, 'sale_id', v_order.sale_id);
  end if;
  if v_order.status <> 'open' then raise exception 'order_closed' using errcode = 'P0001'; end if;

  -- Each dish rounded to the paisa, then added up (the same as the screen).
  select count(*), coalesce(sum(round(unit_price * quantity, 2)), 0) into v_n, v_total
    from business_table_order_items where order_id = p_order_id and status <> 'cancelled';
  if v_n = 0 then raise exception 'nothing_to_bill' using errcode = 'P0001'; end if;
  if p_expected_total is null or p_expected_lines is null or jsonb_typeof(p_expected_lines) <> 'array' then
    raise exception 'expected_missing' using errcode = 'P0001';
  end if;
  if round(p_expected_total, 2) <> v_total then
    raise exception 'total_changed' using errcode = 'P0001';
  end if;
  -- The same dishes, one for one: same count, and every dish the waiter saw is
  -- still there with the same quantity and price.
  select count(*) into v_seen from jsonb_array_elements(p_expected_lines);
  select count(distinct i.id) into v_same
    from jsonb_array_elements(p_expected_lines) e
    join business_table_order_items i
      on i.order_id = p_order_id and i.status <> 'cancelled'
     and i.id::text = lower(e->>'id')
     and i.quantity = (e->>'quantity')::numeric
     and i.unit_price = (e->>'unit_price')::numeric;
  if v_seen <> v_n or v_same <> v_n then
    raise exception 'total_changed' using errcode = 'P0001';
  end if;

  update business_table_orders
     set status = 'billed', closed_at = now(), closed_by = p_user, updated_at = now(),
         bill_total = v_total, payment_mode = p_payment_mode
   where id = p_order_id;
  return jsonb_build_object('status', 'billed', 'order_id', v_order.id, 'table_id', v_order.table_id,
    'total', v_total, 'payment_mode', p_payment_mode, 'sale_id', null, 'lines', v_n);
end $$;

revoke all on function public.table_order_bill(uuid, uuid, text, uuid, numeric, jsonb) from public, anon, authenticated;
grant execute on function public.table_order_bill(uuid, uuid, text, uuid, numeric, jsonb) to service_role;

-- ── Record a billed order's sale, stock and income: all or nothing ──────────
-- p_sale  { id, client_sale_id, items, total, payment_mode, created_by, metadata,
--           party_name, description }
-- p_moves [{ item_id, qty, reason: 'counter_sale' | 'recipe_sale' }], the stock
--         the dishes take, worked out by the server from the shop's items.
-- Answers { status: 'recorded' | 'already', sale_id }.
create or replace function public.table_bill_record(
  p_workspace_id uuid, p_order_id uuid, p_sale jsonb, p_moves jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_order record; v_total numeric; v_n int; v_id uuid; v_m jsonb; v_bal numeric; v_qty numeric;
begin
  select id, table_id into v_order from business_table_orders where id = p_order_id and workspace_id = p_workspace_id;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  perform 1 from business_tables where id = v_order.table_id for update;
  select id, status, bill_total, payment_mode, sale_id into v_order from business_table_orders where id = p_order_id for update;
  if v_order.status <> 'billed' then raise exception 'order_not_billed' using errcode = 'P0001'; end if;
  if v_order.sale_id is not null then
    return jsonb_build_object('status', 'already', 'sale_id', v_order.sale_id);
  end if;

  -- What is recorded must be exactly the bill that was closed.
  select count(*), coalesce(sum(round(unit_price * quantity, 2)), 0) into v_n, v_total
    from business_table_order_items where order_id = p_order_id and status <> 'cancelled';
  if v_total <> v_order.bill_total
     or round((p_sale->>'total')::numeric, 2) <> v_order.bill_total
     or p_sale->>'payment_mode' is distinct from v_order.payment_mode
     or jsonb_typeof(p_sale->'items') <> 'array' or jsonb_array_length(p_sale->'items') <> v_n
     or jsonb_typeof(p_moves) <> 'array' then
    raise exception 'bill_mismatch' using errcode = 'P0001';
  end if;
  v_id := (p_sale->>'id')::uuid;

  -- 1. The sale. Its keys are made from the order; if either is already
  -- held, this is not our sale and nothing is recorded.
  begin
    insert into business_sales (id, workspace_id, client_sale_id, items, total_amount, payment_mode,
                                status, source, created_by, metadata, created_at)
    values (v_id, p_workspace_id, p_sale->>'client_sale_id', p_sale->'items', v_order.bill_total,
            v_order.payment_mode, 'completed', 'table', nullif(p_sale->>'created_by', '')::uuid,
            coalesce(p_sale->'metadata', '{}'::jsonb), now());
  exception when unique_violation then
    raise exception 'bill_key_taken' using errcode = 'P0001';
  end;

  -- 2. The stock it takes, as a counter sale does.
  for v_m in select * from jsonb_array_elements(p_moves) loop
    v_qty := (v_m->>'qty')::numeric;
    if v_qty is null or v_qty <= 0 or coalesce(v_m->>'reason', '') not in ('counter_sale', 'recipe_sale') then
      raise exception 'bill_mismatch' using errcode = 'P0001';
    end if;
    update inventory_items
       set current_stock = coalesce(current_stock, 0) - v_qty, updated_at = now(),
           last_sale_at = case when v_m->>'reason' = 'counter_sale' then now() else last_sale_at end
     where id = (v_m->>'item_id')::uuid and workspace_id = p_workspace_id
     returning current_stock into v_bal;
    if found then
      insert into stock_movements (workspace_id, item_id, change, balance_after, reason, reference_id, created_at)
      values (p_workspace_id, (v_m->>'item_id')::uuid, -v_qty, v_bal, v_m->>'reason', v_id, now());
    end if;
  end loop;

  -- 3. The day's income (the shop's day, Indian time).
  if v_order.bill_total > 0 then
    insert into business_ledger (workspace_id, entry_type, category, amount, party_name, description,
                                 payment_method, payment_status, amount_pending, transaction_date,
                                 source, created_by, invoice_number)
    values (p_workspace_id, 'credit', 'sales', v_order.bill_total, left(p_sale->>'party_name', 200),
            left(p_sale->>'description', 500), v_order.payment_mode, 'paid', 0,
            (now() at time zone 'Asia/Kolkata')::date, 'counter', nullif(p_sale->>'created_by', '')::uuid,
            'counter:' || v_id::text);
  end if;

  -- 4. The bill is finished.
  update business_table_orders set sale_id = v_id, updated_at = now() where id = p_order_id;
  return jsonb_build_object('status', 'recorded', 'sale_id', v_id);
end $$;

revoke all on function public.table_bill_record(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.table_bill_record(uuid, uuid, jsonb, jsonb) to service_role;

-- ── Remove (hide) a table: not while it has an open order or a bill to finish
create or replace function public.table_remove(p_workspace_id uuid, p_table_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from business_tables where id = p_table_id and workspace_id = p_workspace_id and is_active for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from business_table_orders where table_id = p_table_id
              and (status = 'open' or (status = 'billed' and sale_id is null))) then
    raise exception 'table_busy' using errcode = 'P0001';
  end if;
  update business_tables set is_active = false, updated_at = now() where id = p_table_id;
  return jsonb_build_object('status', 'done');
end $$;
revoke all on function public.table_remove(uuid, uuid) from public, anon, authenticated;
grant execute on function public.table_remove(uuid, uuid) to service_role;
