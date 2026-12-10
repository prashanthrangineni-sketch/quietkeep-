-- 20261210180000_restaurant_table_orders.sql
-- QuietKeep Business readiness item 10, part 2: an order per table.
-- Needs 20261210170000_restaurant_tables.sql first.
-- NOT applied by the engineering thread: the Consoles thread applies it after
-- the pull request is merged. Until then a table's order screen says it needs
-- a database update and changes nothing.
--
-- One open order per table at a time. Lines are never deleted: a removed
-- line is marked cancelled, so the kitchen ticket (part 3) and the bill
-- (part 4) can always show what happened. Each line's id comes from the
-- phone, so a retried "add" never adds the dish twice.
--
-- Every change goes through one function below, which first locks the
-- table's row: adding a dish, cancelling an order and removing a table can
-- never cross (no dish lands in an order another phone just cancelled, and
-- no order opens on a table being removed). The functions are for the
-- server key only.
-- Read: the shop owner, and active members allowed to see or take bills.
-- Safe to run twice.

-- ── Tables: a shop's rows can only point at the same shop's rows ───────────
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'business_tables_id_ws_key') then
    alter table public.business_tables add constraint business_tables_id_ws_key unique (id, workspace_id);
  end if;
end $$;

create table if not exists public.business_table_orders (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.business_workspaces(id) on delete cascade,
  table_id      uuid not null,
  status        text not null default 'open',
  opened_by     uuid,
  opened_at     timestamptz not null default now(),
  closed_by     uuid,
  closed_at     timestamptz,
  updated_at    timestamptz not null default now(),
  constraint business_table_orders_table_fk foreign key (table_id, workspace_id)
    references public.business_tables (id, workspace_id) on delete restrict,
  constraint business_table_orders_id_ws_key unique (id, workspace_id),
  constraint business_table_orders_status_check check (status in ('open', 'billed', 'cancelled')),
  constraint business_table_orders_closed_check check ((status = 'open') = (closed_at is null))
);

-- A table has at most one open order.
create unique index if not exists business_table_orders_one_open
  on public.business_table_orders (table_id) where status = 'open';
create index if not exists business_table_orders_ws_idx
  on public.business_table_orders (workspace_id, status);

create table if not exists public.business_table_order_items (
  id            uuid primary key,
  order_id      uuid not null,
  workspace_id  uuid not null references public.business_workspaces(id) on delete cascade,
  item_id       uuid references public.inventory_items(id) on delete set null,
  name          text not null,
  unit_price    numeric(12,2) not null,
  quantity      numeric(10,3) not null,
  note          text,
  status        text not null default 'new',
  added_by      uuid,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint business_table_order_items_order_fk foreign key (order_id, workspace_id)
    references public.business_table_orders (id, workspace_id) on delete cascade,
  constraint business_table_order_items_name_check check (length(btrim(name)) between 1 and 80),
  constraint business_table_order_items_price_check check (unit_price >= 0 and unit_price <= 1000000),
  constraint business_table_order_items_qty_check check (quantity > 0 and quantity <= 999),
  constraint business_table_order_items_note_check check (note is null or length(note) <= 120),
  constraint business_table_order_items_status_check check (status in ('new', 'sent', 'cancelled'))
);
create index if not exists business_table_order_items_order_idx
  on public.business_table_order_items (order_id, created_at);

alter table public.business_table_orders enable row level security;
alter table public.business_table_order_items enable row level security;

drop policy if exists business_table_orders_owner_read on public.business_table_orders;
create policy business_table_orders_owner_read on public.business_table_orders
  for select to authenticated using (
    workspace_id in (select w.id from public.business_workspaces w where w.owner_user_id = auth.uid())
  );
drop policy if exists business_table_orders_member_read on public.business_table_orders;
create policy business_table_orders_member_read on public.business_table_orders
  for select to authenticated using (
    public.check_biz_permission(auth.uid(), workspace_id, 'billing', 'view')
    or public.check_biz_permission(auth.uid(), workspace_id, 'billing', 'create')
  );
drop policy if exists business_table_order_items_owner_read on public.business_table_order_items;
create policy business_table_order_items_owner_read on public.business_table_order_items
  for select to authenticated using (
    workspace_id in (select w.id from public.business_workspaces w where w.owner_user_id = auth.uid())
  );
drop policy if exists business_table_order_items_member_read on public.business_table_order_items;
create policy business_table_order_items_member_read on public.business_table_order_items
  for select to authenticated using (
    public.check_biz_permission(auth.uid(), workspace_id, 'billing', 'view')
    or public.check_biz_permission(auth.uid(), workspace_id, 'billing', 'create')
  );
revoke insert, update, delete, truncate on public.business_table_orders from anon, authenticated;
revoke insert, update, delete, truncate on public.business_table_order_items from anon, authenticated;

-- ── Add one dish to a table's order ────────────────────────────────────────
-- A dish from the shop's list always takes the shop's price; a list dish
-- with no price is refused (set its price under Stock first). A dish typed
-- by hand carries the price typed with it.
create or replace function public.table_order_add_line(
  p_workspace_id uuid, p_table_id uuid, p_line_id uuid, p_item_id uuid,
  p_name text, p_unit_price numeric, p_quantity numeric, p_note text, p_user uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_table record; v_item record; v_prev record; v_order uuid;
  v_name text := p_name; v_price numeric := p_unit_price; v_count int;
begin
  select id, is_active into v_table from business_tables
   where id = p_table_id and workspace_id = p_workspace_id for update;
  if not found or not v_table.is_active then
    raise exception 'table_not_found' using errcode = 'P0002';
  end if;

  select i.id, i.order_id, i.workspace_id, o.table_id, o.status as order_status into v_prev
    from business_table_order_items i join business_table_orders o on o.id = i.order_id
   where i.id = p_line_id;
  if found then
    if v_prev.workspace_id = p_workspace_id and v_prev.table_id = p_table_id and v_prev.order_status = 'open' then
      return jsonb_build_object('status', 'already', 'order_id', v_prev.order_id);
    end if;
    if v_prev.workspace_id = p_workspace_id and v_prev.table_id = p_table_id then
      raise exception 'order_closed' using errcode = 'P0001';   -- sent again after the order was closed
    end if;
    raise exception 'line_id_taken' using errcode = 'P0001';
  end if;

  if p_item_id is not null then
    select id, name, selling_price, status into v_item from inventory_items
     where id = p_item_id and workspace_id = p_workspace_id;
    if not found or coalesce(v_item.status, 'active') <> 'active' then
      raise exception 'item_not_found' using errcode = 'P0002';
    end if;
    if v_item.selling_price is null then
      raise exception 'price_missing' using errcode = 'P0001';
    end if;
    if v_item.selling_price < 0 or v_item.selling_price > 1000000 then
      raise exception 'item_price_invalid' using errcode = 'P0001';
    end if;
    v_name := left(regexp_replace(btrim(v_item.name), '\s+', ' ', 'g'), 80);
    v_price := v_item.selling_price;
  end if;
  if v_price is null then raise exception 'price_invalid' using errcode = 'P0001'; end if;

  select id into v_order from business_table_orders
   where table_id = p_table_id and workspace_id = p_workspace_id and status = 'open';
  if v_order is null then
    insert into business_table_orders (workspace_id, table_id, status, opened_by)
    values (p_workspace_id, p_table_id, 'open', p_user) returning id into v_order;
  end if;

  select count(*) into v_count from business_table_order_items
   where order_id = v_order and status <> 'cancelled';
  if v_count >= 300 then raise exception 'too_many_lines' using errcode = 'P0001'; end if;

  insert into business_table_order_items
    (id, order_id, workspace_id, item_id, name, unit_price, quantity, note, status, added_by)
  values (p_line_id, v_order, p_workspace_id, p_item_id, v_name, v_price, p_quantity, p_note, 'new', p_user);
  return jsonb_build_object('status', 'added', 'order_id', v_order);
end $$;

-- ── Change a dish's quantity, or cancel it ─────────────────────────────────
-- p_from is the quantity the phone saw: if another phone changed it in the
-- meantime nothing is changed ('changed'), so no tap is lost silently.
-- Dishes the kitchen has ('sent') change only when p_may_change_sent.
create or replace function public.table_order_change_line(
  p_workspace_id uuid, p_line_id uuid, p_cancel boolean, p_from numeric, p_quantity numeric, p_may_change_sent boolean
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_line record; v_table uuid;
begin
  select o.table_id into v_table from business_table_order_items i join business_table_orders o on o.id = i.order_id
   where i.id = p_line_id and i.workspace_id = p_workspace_id;
  if v_table is null then raise exception 'line_not_found' using errcode = 'P0002'; end if;
  perform 1 from business_tables where id = v_table for update;
  select i.id, i.status, i.quantity, o.status as order_status, o.table_id into v_line
    from business_table_order_items i join business_table_orders o on o.id = i.order_id
   where i.id = p_line_id and i.workspace_id = p_workspace_id;
  if v_line.order_status <> 'open' then raise exception 'order_closed' using errcode = 'P0001'; end if;
  if v_line.status = 'cancelled' then
    if p_cancel then return jsonb_build_object('status', 'already', 'table_id', v_line.table_id); end if;
    raise exception 'line_cancelled' using errcode = 'P0001';
  end if;
  if v_line.status = 'sent' and not coalesce(p_may_change_sent, false) then
    raise exception 'line_sent' using errcode = '42501';
  end if;
  if p_cancel then
    update business_table_order_items set status = 'cancelled', updated_at = now() where id = p_line_id;
  else
    if p_from is null or v_line.quantity <> p_from then
      return jsonb_build_object('status', 'changed', 'table_id', v_line.table_id);
    end if;
    update business_table_order_items set quantity = p_quantity, updated_at = now() where id = p_line_id;
  end if;
  return jsonb_build_object('status', 'done', 'table_id', v_line.table_id);
end $$;

-- ── Cancel a whole open order ──────────────────────────────────────────────
create or replace function public.table_order_cancel(
  p_workspace_id uuid, p_order_id uuid, p_user uuid, p_may_change_sent boolean
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_order record;
begin
  select id, table_id into v_order from business_table_orders where id = p_order_id and workspace_id = p_workspace_id;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  perform 1 from business_tables where id = v_order.table_id for update;
  select id, table_id, status into v_order from business_table_orders where id = p_order_id;
  if v_order.status <> 'open' then raise exception 'order_closed' using errcode = 'P0001'; end if;
  if not coalesce(p_may_change_sent, false) and exists (
    select 1 from business_table_order_items where order_id = p_order_id and status = 'sent') then
    raise exception 'line_sent' using errcode = '42501';
  end if;
  update business_table_orders set status = 'cancelled', closed_at = now(), closed_by = p_user, updated_at = now()
   where id = p_order_id;
  return jsonb_build_object('status', 'done', 'table_id', v_order.table_id);
end $$;

-- ── Remove (hide) a table, only when it has no open order ───────────────────
create or replace function public.table_remove(p_workspace_id uuid, p_table_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform 1 from business_tables where id = p_table_id and workspace_id = p_workspace_id and is_active for update;
  if not found then raise exception 'not_found' using errcode = 'P0002'; end if;
  if exists (select 1 from business_table_orders where table_id = p_table_id and status = 'open') then
    raise exception 'table_busy' using errcode = 'P0001';
  end if;
  update business_tables set is_active = false, updated_at = now() where id = p_table_id;
  return jsonb_build_object('status', 'done');
end $$;

-- ── Open orders of a shop, with totals (each dish rounded to the paisa) ─────
create or replace function public.table_orders_summary(p_workspace_id uuid) returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', o.id, 'table_id', o.table_id, 'opened_at', o.opened_at,
           'total', coalesce((select sum(round(i.unit_price * i.quantity, 2)) from business_table_order_items i
                               where i.order_id = o.id and i.status <> 'cancelled'), 0),
           'lines', (select count(*) from business_table_order_items i where i.order_id = o.id and i.status <> 'cancelled'))), '[]'::jsonb)
    from business_table_orders o where o.workspace_id = p_workspace_id and o.status = 'open';
$$;

revoke all on function public.table_order_add_line(uuid, uuid, uuid, uuid, text, numeric, numeric, text, uuid) from public, anon, authenticated;
revoke all on function public.table_order_change_line(uuid, uuid, boolean, numeric, numeric, boolean) from public, anon, authenticated;
revoke all on function public.table_order_cancel(uuid, uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.table_remove(uuid, uuid) from public, anon, authenticated;
revoke all on function public.table_orders_summary(uuid) from public, anon, authenticated;
grant execute on function public.table_order_add_line(uuid, uuid, uuid, uuid, text, numeric, numeric, text, uuid) to service_role;
grant execute on function public.table_order_change_line(uuid, uuid, boolean, numeric, numeric, boolean) to service_role;
grant execute on function public.table_order_cancel(uuid, uuid, uuid, boolean) to service_role;
grant execute on function public.table_remove(uuid, uuid) to service_role;
grant execute on function public.table_orders_summary(uuid) to service_role;
