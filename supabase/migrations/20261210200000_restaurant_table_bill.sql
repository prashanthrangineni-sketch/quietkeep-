-- Restaurant part 4 of 4 (readiness item 10): the bill from the table.
--
-- "Bill" closes a table's open order in one locked step and keeps what was
-- billed (the total and cash or UPI) on the order. The server then records
-- the sale through the same path as the counter (stock, day's sales, the
-- receipt with the shop's UPI QR), keyed on the order, so a retry never makes
-- a second sale. sale_id stays empty until that sale exists: the table screen
-- offers "Finish the bill" for such an order, so no bill is ever lost.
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
-- p_expected_total: the total the waiter saw. If given and the dishes now add
-- up to something else (another phone changed the order), nothing is billed.
drop function if exists public.table_order_bill(uuid, uuid, text, uuid);
create or replace function public.table_order_bill(
  p_workspace_id uuid, p_order_id uuid, p_payment_mode text, p_user uuid, p_expected_total numeric default null
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_order record; v_total numeric; v_n int;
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
  if p_expected_total is not null and round(p_expected_total, 2) <> v_total then
    raise exception 'total_changed' using errcode = 'P0001';
  end if;

  update business_table_orders
     set status = 'billed', closed_at = now(), closed_by = p_user, updated_at = now(),
         bill_total = v_total, payment_mode = p_payment_mode
   where id = p_order_id;
  return jsonb_build_object('status', 'billed', 'order_id', v_order.id, 'table_id', v_order.table_id,
    'total', v_total, 'payment_mode', p_payment_mode, 'sale_id', null, 'lines', v_n);
end $$;

revoke all on function public.table_order_bill(uuid, uuid, text, uuid, numeric) from public, anon, authenticated;
grant execute on function public.table_order_bill(uuid, uuid, text, uuid, numeric) to service_role;
