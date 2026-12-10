-- 20261210130000_business_khata.sql
-- QuietKeep Business readiness item 6: khata (udhaar) balances.
-- NOT applied by the engineering thread: the Consoles thread applies it.
--
-- Before this, a customer's "owes" balance (business_customers.
-- outstanding_balance) was only set by an import or lowered by a payment;
-- nothing raised it when goods were given on credit, and there was no record
-- of what made up the balance.
--
-- Now every khata change is one row here, and khata_add_entry() writes that
-- row and moves the balance in one transaction (the customer row is locked,
-- so two entries at the same moment cannot lose one). The phone's own entry
-- id makes a repeated request count once.
--
--   credit   the customer took goods / money on credit   balance goes UP
--   payment  the customer paid back                      balance goes DOWN
--
-- A balance below 0 is an advance (the shop owes the customer).
-- Safe to run twice.

create table if not exists public.business_khata_entries (
  id               uuid primary key default gen_random_uuid(),
  workspace_id     uuid not null references public.business_workspaces(id) on delete cascade,
  customer_id      uuid not null references public.business_customers(id) on delete cascade,
  kind             text not null default 'credit',  -- khata_add_entry() always sets it
  amount           numeric(12,2) not null,
  note             text,
  entry_date       date not null default current_date,
  balance_after    numeric(12,2),
  client_entry_id  text,
  created_by       uuid,
  created_at       timestamptz not null default now(),
  constraint business_khata_entries_kind_check check (kind in ('credit', 'payment')),
  constraint business_khata_entries_amount_check check (amount > 0 and amount <= 100000000),
  constraint business_khata_entries_note_check check (note is null or length(note) <= 300)
);

create unique index if not exists business_khata_entries_client_key
  on public.business_khata_entries (workspace_id, client_entry_id)
  where client_entry_id is not null;

create index if not exists business_khata_entries_customer_idx
  on public.business_khata_entries (workspace_id, customer_id, created_at desc);

alter table public.business_khata_entries enable row level security;

-- Read: the shop owner and its active members (same as business_ledger).
-- Writes: only through the server (service role) and khata_add_entry().
drop policy if exists business_khata_entries_owner_read on public.business_khata_entries;
create policy business_khata_entries_owner_read on public.business_khata_entries
  for select to authenticated using (
    workspace_id in (select w.id from public.business_workspaces w where w.owner_user_id = auth.uid())
  );
drop policy if exists business_khata_entries_member_read on public.business_khata_entries;
create policy business_khata_entries_member_read on public.business_khata_entries
  for select to authenticated using (
    workspace_id in (select m.workspace_id from public.business_members m
                      where m.user_id = auth.uid() and m.status = 'active')
  );
revoke insert, update, delete, truncate on public.business_khata_entries from anon, authenticated;

create or replace function public.khata_add_entry(
  p_workspace_id    uuid,
  p_customer_id     uuid,
  p_kind            text,
  p_amount          numeric,
  p_note            text default null,
  p_entry_date      date default null,
  p_client_entry_id text default null,
  p_created_by      uuid default null
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance numeric;
  v_existing business_khata_entries%rowtype;
  v_amount numeric := round(p_amount, 2);
  v_new numeric;
  v_id uuid;
begin
  if p_kind not in ('credit', 'payment') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;
  if v_amount is null or v_amount <= 0 or v_amount > 100000000 then
    return jsonb_build_object('ok', false, 'reason', 'bad_amount');
  end if;

  -- Lock the customer: entries for one customer happen one at a time.
  select coalesce(outstanding_balance, 0) into v_balance
    from business_customers
   where id = p_customer_id and workspace_id = p_workspace_id
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_customer');
  end if;

  -- The same entry sent again (e.g. a retry after a lost reply): count once.
  if p_client_entry_id is not null then
    select * into v_existing from business_khata_entries
     where workspace_id = p_workspace_id and client_entry_id = p_client_entry_id;
    if found then
      -- The same id for something else is a mistake on the phone, not a retry.
      if v_existing.customer_id <> p_customer_id or v_existing.kind <> p_kind or v_existing.amount <> v_amount then
        return jsonb_build_object('ok', false, 'reason', 'entry_id_used');
      end if;
      return jsonb_build_object('ok', true, 'duplicate', true, 'entry_id', v_existing.id,
                                'balance', v_balance);
    end if;
  end if;

  v_new := v_balance + case when p_kind = 'credit' then v_amount else -v_amount end;

  insert into business_khata_entries (workspace_id, customer_id, kind, amount, note, entry_date,
                                      balance_after, client_entry_id, created_by, created_at)
  values (p_workspace_id, p_customer_id, p_kind, v_amount, nullif(left(btrim(coalesce(p_note, '')), 300), ''),
          coalesce(p_entry_date, current_date), v_new, p_client_entry_id, p_created_by,
          clock_timestamp())  -- the time after the lock, so entries list in the order they were applied
  returning id into v_id;

  update business_customers
     set outstanding_balance   = v_new,
         total_business        = coalesce(total_business, 0) + case when p_kind = 'credit' then v_amount else 0 end,
         last_transaction_date = greatest(coalesce(last_transaction_date, coalesce(p_entry_date, current_date)),
                                          coalesce(p_entry_date, current_date))
   where id = p_customer_id and workspace_id = p_workspace_id;

  return jsonb_build_object('ok', true, 'entry_id', v_id, 'balance', v_new);
end;
$$;

revoke all on function public.khata_add_entry(uuid, uuid, text, numeric, text, date, text, uuid) from public, anon, authenticated;
grant execute on function public.khata_add_entry(uuid, uuid, text, numeric, text, date, text, uuid) to service_role;
