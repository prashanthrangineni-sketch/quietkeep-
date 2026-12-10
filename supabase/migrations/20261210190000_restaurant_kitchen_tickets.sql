-- 20261210190000_restaurant_kitchen_tickets.sql
-- QuietKeep Business readiness item 10, part 3: the kitchen order ticket
-- (KOT). Needs 20261210170000 and 20261210180000 first.
-- NOT applied by the engineering thread: the Consoles thread applies it after
-- the pull request is merged. Until then "Send to kitchen" says it needs a
-- database update and changes nothing.
--
-- "Send to kitchen" puts every new dish of a table's order on one ticket
-- with the next KOT number of the day (India time), and marks those dishes
-- sent (from then on only the owner can change them). The ticket id comes
-- from the phone, so a retried send never makes a second ticket. The
-- kitchen marks a ticket ready. Nothing is deleted.
-- Read: the owner, and staff allowed to see or take bills. Writes: only the
-- functions below, for the server key. Safe to run twice.

create table if not exists public.business_kitchen_tickets (
  id            uuid primary key,
  workspace_id  uuid not null references public.business_workspaces(id) on delete cascade,
  order_id      uuid not null,
  table_id      uuid not null,
  kot_date      date not null,
  kot_no        integer not null,
  status        text not null default 'new',
  created_by    uuid,
  created_at    timestamptz not null default now(),
  ready_by      uuid,
  ready_at      timestamptz,
  constraint business_kitchen_tickets_order_fk foreign key (order_id, workspace_id)
    references public.business_table_orders (id, workspace_id) on delete cascade,
  constraint business_kitchen_tickets_table_fk foreign key (table_id, workspace_id)
    references public.business_tables (id, workspace_id) on delete restrict,
  constraint business_kitchen_tickets_no_key unique (workspace_id, kot_date, kot_no),
  constraint business_kitchen_tickets_status_check check (status in ('new', 'ready')),
  constraint business_kitchen_tickets_ready_check check ((status = 'ready') = (ready_at is not null)),
  constraint business_kitchen_tickets_no_check check (kot_no > 0)
);
create index if not exists business_kitchen_tickets_ws_idx
  on public.business_kitchen_tickets (workspace_id, status, created_at);

alter table public.business_table_order_items
  add column if not exists ticket_id uuid references public.business_kitchen_tickets(id) on delete set null;
-- What the kitchen was actually asked for: the quantity at the moment of
-- sending. If the owner changes a sent dish later, the ticket shows both.
alter table public.business_table_order_items
  add column if not exists sent_quantity numeric(10,3);
create index if not exists business_table_order_items_ticket_idx
  on public.business_table_order_items (ticket_id) where ticket_id is not null;

alter table public.business_kitchen_tickets enable row level security;
drop policy if exists business_kitchen_tickets_owner_read on public.business_kitchen_tickets;
create policy business_kitchen_tickets_owner_read on public.business_kitchen_tickets
  for select to authenticated using (
    workspace_id in (select w.id from public.business_workspaces w where w.owner_user_id = auth.uid())
  );
drop policy if exists business_kitchen_tickets_member_read on public.business_kitchen_tickets;
create policy business_kitchen_tickets_member_read on public.business_kitchen_tickets
  for select to authenticated using (
    public.check_biz_permission(auth.uid(), workspace_id, 'billing', 'view')
    or public.check_biz_permission(auth.uid(), workspace_id, 'billing', 'create')
  );
revoke insert, update, delete, truncate on public.business_kitchen_tickets from anon, authenticated;

-- ── Send the new dishes of an order to the kitchen ─────────────────────────
create or replace function public.kitchen_send(
  p_workspace_id uuid, p_order_id uuid, p_ticket_id uuid, p_user uuid
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_order record; v_prev record; v_day date; v_no int; v_n int;
begin
  -- The same send again (a retry): the ticket already made.
  select id, kot_no, workspace_id, order_id into v_prev from business_kitchen_tickets where id = p_ticket_id;
  if found then
    if v_prev.workspace_id = p_workspace_id and v_prev.order_id = p_order_id then
      return jsonb_build_object('status', 'already', 'ticket_id', v_prev.id, 'kot_no', v_prev.kot_no);
    end if;
    raise exception 'ticket_id_taken' using errcode = 'P0001';
  end if;

  select id, table_id into v_order from business_table_orders where id = p_order_id and workspace_id = p_workspace_id;
  if not found then raise exception 'order_not_found' using errcode = 'P0002'; end if;
  -- The table first (as every order change does), then the shop's KOT counter.
  perform 1 from business_tables where id = v_order.table_id for update;
  perform pg_advisory_xact_lock(hashtextextended('kot:' || p_workspace_id::text, 0));
  -- A retry that was waiting on the lock while the first send finished.
  select id, kot_no, workspace_id, order_id into v_prev from business_kitchen_tickets where id = p_ticket_id;
  if found then
    if v_prev.workspace_id = p_workspace_id and v_prev.order_id = p_order_id then
      return jsonb_build_object('status', 'already', 'ticket_id', v_prev.id, 'kot_no', v_prev.kot_no);
    end if;
    raise exception 'ticket_id_taken' using errcode = 'P0001';
  end if;
  select id, table_id, status into v_order from business_table_orders where id = p_order_id;
  if v_order.status <> 'open' then raise exception 'order_closed' using errcode = 'P0001'; end if;

  select count(*) into v_n from business_table_order_items where order_id = p_order_id and status = 'new';
  if v_n = 0 then raise exception 'nothing_to_send' using errcode = 'P0001'; end if;

  v_day := (now() at time zone 'Asia/Kolkata')::date;
  select coalesce(max(kot_no), 0) + 1 into v_no from business_kitchen_tickets
   where workspace_id = p_workspace_id and kot_date = v_day;
  insert into business_kitchen_tickets (id, workspace_id, order_id, table_id, kot_date, kot_no, status, created_by)
  values (p_ticket_id, p_workspace_id, p_order_id, v_order.table_id, v_day, v_no, 'new', p_user);
  update business_table_order_items set status = 'sent', ticket_id = p_ticket_id, sent_quantity = quantity, updated_at = now()
   where order_id = p_order_id and status = 'new';
  return jsonb_build_object('status', 'sent', 'ticket_id', p_ticket_id, 'kot_no', v_no, 'lines', v_n);
end $$;

-- ── The kitchen marks a ticket ready ───────────────────────────────────────
create or replace function public.kitchen_ready(p_workspace_id uuid, p_ticket_id uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  update business_kitchen_tickets set status = 'ready', ready_at = now(), ready_by = p_user
   where id = p_ticket_id and workspace_id = p_workspace_id and status = 'new'
  returning id into v;
  if found then return jsonb_build_object('status', 'done'); end if;
  if exists (select 1 from business_kitchen_tickets where id = p_ticket_id and workspace_id = p_workspace_id) then
    return jsonb_build_object('status', 'already');
  end if;
  raise exception 'ticket_not_found' using errcode = 'P0002';
end $$;

revoke all on function public.kitchen_send(uuid, uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function public.kitchen_ready(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.kitchen_send(uuid, uuid, uuid, uuid) to service_role;
grant execute on function public.kitchen_ready(uuid, uuid, uuid) to service_role;
