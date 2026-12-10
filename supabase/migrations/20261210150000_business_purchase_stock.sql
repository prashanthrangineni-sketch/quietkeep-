-- 20261210150000_business_purchase_stock.sql
-- QuietKeep Business readiness item 9: stock bought from a supplier.
-- NOT applied by the engineering thread: the Consoles thread applies it
-- after the pull request that adds it is merged. Until then the Purchase
-- button answers "needs a database update" and changes nothing.
--
-- WHY A DATABASE FUNCTION: a purchase line is two writes, the stock record
-- (with a fixed id, so a retry is refused) and the item's stock. Done one by
-- one from the server, a cut-off between them leaves a record that cannot
-- tell whether the stock was raised, so "Save again" either adds the stock
-- twice or not at all (found by the independent check, 10 Dec 2026). Here
-- both happen in one transaction: all or nothing, and a repeat of the same
-- record id adds nothing.
--
-- Only the server (service_role) may call it. Safe to run twice.

create or replace function public.purchase_add_stock(
  p_id uuid,             -- the record's fixed id (from the phone's purchase id)
  p_workspace_id uuid,
  p_item_id uuid,
  p_quantity numeric,
  p_reference_id uuid,   -- the purchase id
  p_unit_cost numeric    -- null: keep the item's purchase price
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric;
  v_inserted uuid;
begin
  -- NaN is not <= 0 in Postgres, so it is refused by name.
  if p_quantity is null or p_quantity = 'NaN'::numeric or p_quantity <= 0 then
    raise exception 'quantity must be more than 0' using errcode = '22023';
  end if;

  insert into public.stock_movements (id, workspace_id, item_id, change, balance_after, reason, reference_id, created_at)
  values (p_id, p_workspace_id, p_item_id, p_quantity, null, 'purchase', p_reference_id, clock_timestamp())
  on conflict (id) do nothing
  returning id into v_inserted;

  if v_inserted is null then
    -- Already done by an earlier attempt (the same purchase line).
    select balance_after into v_balance from public.stock_movements where id = p_id;
    return jsonb_build_object('status', 'already', 'balance', v_balance);
  end if;

  update public.inventory_items
     set current_stock = coalesce(current_stock, 0) + p_quantity,
         purchase_price = case when p_unit_cost is null or p_unit_cost = 'NaN'::numeric or p_unit_cost < 0 then purchase_price else p_unit_cost end,
         updated_at = now()
   where id = p_item_id and workspace_id = p_workspace_id
  returning current_stock into v_balance;

  if not found then
    -- Not this shop's item: undo the record too (the whole call is undone).
    raise exception 'item not found' using errcode = 'P0002';
  end if;

  update public.stock_movements set balance_after = v_balance where id = p_id;
  return jsonb_build_object('status', 'added', 'balance', v_balance);
end;
$$;

revoke all on function public.purchase_add_stock(uuid, uuid, uuid, numeric, uuid, numeric) from public, anon, authenticated;
grant execute on function public.purchase_add_stock(uuid, uuid, uuid, numeric, uuid, numeric) to service_role;
