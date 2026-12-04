-- 4 December 2026 - privacy test fixes (master plan 3.7). DATA-AFFECTING: rules only, no rows change.
--
-- The new table-by-table privacy test (scripts/rls/run-rls-test.sh) signed in
-- as one account and tried to read, change, delete and add rows of another
-- account in all 123 tables. Reads, changes and deletes of other people's rows
-- were refused everywhere except one table. It found five holes, closed here:
--
--   1. family_members - anyone could add a family row naming any other person
--      as "active" family. get_family_intents() then showed that person's
--      intents (and email). Family rows are now made only by accepting an
--      invite (accept_family_invite, unchanged). People can still see, update
--      (location sharing) and delete their own family rows, but cannot change
--      who is in the row or switch a row to "active" themselves.
--   2. qk_connections - a person could create a connection that claimed the
--      OTHER person asked for it, already "accepted". Now a request is always
--      from the signed-in person, starts as "pending", and only the person who
--      received it can accept it.
--   3. business_approvals - anyone could drop an approval card (for example a
--      WhatsApp reply with any phone number) into another shop's one-tap
--      approval queue. Now the shop must be the person's own or one they work
--      at.
--   4. keeps and nudge_queue - the same shop tag could be put on a person's
--      own keep or nudge. Harmless today (every read filters by the writer),
--      closed the same way so a later screen cannot trip over it.
--   5. biz_role_templates - every signed-in person could read every shop's
--      custom staff roles. Now: the built-in roles, plus the roles of shops
--      they own or work at.
--
-- The server (service key) is not affected by any of this.
-- Undo: see the block at the bottom.

-- Shops the signed-in person owns or is an active member of.
create or replace function public.qk_my_workspace_ids() returns setof uuid
language sql stable security definer set search_path = public, pg_temp as $$
  select w.id from public.business_workspaces w where w.owner_user_id = auth.uid()
  union
  select m.workspace_id from public.business_members m where m.user_id = auth.uid() and m.status = 'active'
$$;
revoke all on function public.qk_my_workspace_ids() from public, anon;
grant execute on function public.qk_my_workspace_ids() to authenticated, service_role;

-- 1. family_members --------------------------------------------------------------
drop policy if exists family_members_access on public.family_members;
drop policy if exists family_members_select on public.family_members;
drop policy if exists family_members_update on public.family_members;
drop policy if exists family_members_delete on public.family_members;
create policy family_members_select on public.family_members for select to authenticated
  using ((select auth.uid()) in (owner_user_id, member_user_id));
create policy family_members_update on public.family_members for update to authenticated
  using ((select auth.uid()) in (owner_user_id, member_user_id))
  with check ((select auth.uid()) in (owner_user_id, member_user_id));
create policy family_members_delete on public.family_members for delete to authenticated
  using ((select auth.uid()) in (owner_user_id, member_user_id));
-- No insert rule: new family rows come only from accept_family_invite().

create or replace function public.family_members_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.owner_user_id := old.owner_user_id;
    new.member_user_id := old.member_user_id;
    new.member_email := old.member_email;
    if new.status = 'active' and old.status is distinct from 'active' then
      new.status := old.status;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists family_members_guard on public.family_members;
create trigger family_members_guard before update on public.family_members
  for each row execute function public.family_members_guard();

-- 2. qk_connections --------------------------------------------------------------
drop policy if exists qk_connections_own on public.qk_connections;
drop policy if exists qk_connections_select on public.qk_connections;
drop policy if exists qk_connections_request on public.qk_connections;
drop policy if exists qk_connections_respond on public.qk_connections;
drop policy if exists qk_connections_delete on public.qk_connections;
create policy qk_connections_select on public.qk_connections for select to authenticated
  using ((select auth.uid()) in (requester_id, receiver_id));
create policy qk_connections_request on public.qk_connections for insert to authenticated
  with check ((select auth.uid()) = requester_id and status = 'pending');
create policy qk_connections_respond on public.qk_connections for update to authenticated
  using ((select auth.uid()) in (requester_id, receiver_id))
  with check ((select auth.uid()) = receiver_id
              or ((select auth.uid()) = requester_id and status <> 'accepted'));
create policy qk_connections_delete on public.qk_connections for delete to authenticated
  using ((select auth.uid()) in (requester_id, receiver_id));

create or replace function public.qk_connections_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if current_user in ('authenticated', 'anon') then
    new.requester_id := old.requester_id;
    new.receiver_id := old.receiver_id;
  end if;
  return new;
end $$;
drop trigger if exists qk_connections_guard on public.qk_connections;
create trigger qk_connections_guard before update on public.qk_connections
  for each row execute function public.qk_connections_guard();

-- 3 and 4. A shop tag must be a shop of your own ---------------------------------
-- Restrictive rules: they add a condition on top of the existing ones.
drop policy if exists business_approvals_own_shop_insert on public.business_approvals;
drop policy if exists business_approvals_own_shop_update on public.business_approvals;
create policy business_approvals_own_shop_insert on public.business_approvals as restrictive for insert to public
  with check (workspace_id is null or workspace_id in (select public.qk_my_workspace_ids()));
create policy business_approvals_own_shop_update on public.business_approvals as restrictive for update to public
  using (true)
  with check (workspace_id is null or workspace_id in (select public.qk_my_workspace_ids()));

drop policy if exists keeps_own_shop_insert on public.keeps;
drop policy if exists keeps_own_shop_update on public.keeps;
create policy keeps_own_shop_insert on public.keeps as restrictive for insert to public
  with check (workspace_id is null or workspace_id in (select public.qk_my_workspace_ids()));
create policy keeps_own_shop_update on public.keeps as restrictive for update to public
  using (true)
  with check (workspace_id is null or workspace_id in (select public.qk_my_workspace_ids()));

drop policy if exists nudge_queue_own_shop_insert on public.nudge_queue;
drop policy if exists nudge_queue_own_shop_update on public.nudge_queue;
create policy nudge_queue_own_shop_insert on public.nudge_queue as restrictive for insert to public
  with check (workspace_id is null or workspace_id in (select public.qk_my_workspace_ids()));
create policy nudge_queue_own_shop_update on public.nudge_queue as restrictive for update to public
  using (true)
  with check (workspace_id is null or workspace_id in (select public.qk_my_workspace_ids()));

-- 5. biz_role_templates ----------------------------------------------------------
drop policy if exists biz_role_templates_read on public.biz_role_templates;
create policy biz_role_templates_read on public.biz_role_templates for select to authenticated
  using (is_system or workspace_id in (select public.qk_my_workspace_ids()));

-- Undo -------------------------------------------------------------------------------
-- drop policy if exists family_members_select on public.family_members;
-- drop policy if exists family_members_update on public.family_members;
-- drop policy if exists family_members_delete on public.family_members;
-- drop trigger if exists family_members_guard on public.family_members;
-- drop function if exists public.family_members_guard();
-- create policy family_members_access on public.family_members for all to public
--   using ((owner_user_id = (select auth.uid())) or (member_user_id = (select auth.uid())));
-- drop policy if exists qk_connections_select on public.qk_connections;
-- drop policy if exists qk_connections_request on public.qk_connections;
-- drop policy if exists qk_connections_respond on public.qk_connections;
-- drop policy if exists qk_connections_delete on public.qk_connections;
-- drop trigger if exists qk_connections_guard on public.qk_connections;
-- drop function if exists public.qk_connections_guard();
-- create policy qk_connections_own on public.qk_connections for all to public
--   using (((select auth.uid()) = requester_id) or ((select auth.uid()) = receiver_id))
--   with check (((select auth.uid()) = requester_id) or ((select auth.uid()) = receiver_id));
-- drop policy if exists business_approvals_own_shop_insert on public.business_approvals;
-- drop policy if exists business_approvals_own_shop_update on public.business_approvals;
-- drop policy if exists keeps_own_shop_insert on public.keeps;
-- drop policy if exists keeps_own_shop_update on public.keeps;
-- drop policy if exists nudge_queue_own_shop_insert on public.nudge_queue;
-- drop policy if exists nudge_queue_own_shop_update on public.nudge_queue;
-- drop policy if exists biz_role_templates_read on public.biz_role_templates;
-- create policy biz_role_templates_read on public.biz_role_templates for select to authenticated using (true);
-- drop function if exists public.qk_my_workspace_ids();
