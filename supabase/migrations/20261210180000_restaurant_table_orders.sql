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
-- Read: the shop owner and its active members. Writes: only through the
-- server (/api/business/tables/orders). Safe to run twice.

create table if not exists public.business_table_orders (
  id            uuid primary key default gen_random_uuid(),
  workspace_id  uuid not null references public.business_workspaces(id) on delete cascade,
  table_id      uuid not null references public.business_tables(id) on delete restrict,
  status        text not null default 'open',
  opened_by     uuid,
  opened_at     timestamptz not null default now(),
  closed_by     uuid,
  closed_at     timestamptz,
  updated_at    timestamptz not null default now(),
  constraint business_table_orders_status_check check (status in ('open', 'billed', 'cancelled')),
  constraint business_table_orders_closed_check check ((status = 'open') = (closed_at is null))
);

-- A table has at most one open order; two waiters starting one at once get the same order.
create unique index if not exists business_table_orders_one_open
  on public.business_table_orders (table_id) where status = 'open';
create index if not exists business_table_orders_ws_idx
  on public.business_table_orders (workspace_id, status);

create table if not exists public.business_table_order_items (
  id            uuid primary key,
  order_id      uuid not null references public.business_table_orders(id) on delete cascade,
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
    workspace_id in (select m.workspace_id from public.business_members m
                      where m.user_id = auth.uid() and m.status = 'active')
  );
drop policy if exists business_table_order_items_owner_read on public.business_table_order_items;
create policy business_table_order_items_owner_read on public.business_table_order_items
  for select to authenticated using (
    workspace_id in (select w.id from public.business_workspaces w where w.owner_user_id = auth.uid())
  );
drop policy if exists business_table_order_items_member_read on public.business_table_order_items;
create policy business_table_order_items_member_read on public.business_table_order_items
  for select to authenticated using (
    workspace_id in (select m.workspace_id from public.business_members m
                      where m.user_id = auth.uid() and m.status = 'active')
  );
revoke insert, update, delete, truncate on public.business_table_orders from anon, authenticated;
revoke insert, update, delete, truncate on public.business_table_order_items from anon, authenticated;
