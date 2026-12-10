-- 10 December 2026 - Staff can use the shop again: every role has default permissions.
--
-- DATABASE STEP NEEDED: this file is NOT applied by the pull request. Until it
-- is applied, shops behave exactly as before: owners can do everything, and a
-- staff member of a shop with no role settings is refused (as today).
--
-- Plain words:
--   A shop's staff get their rights from that shop's role settings
--   (biz_role_templates). Nothing ever created those settings, so only 1 of
--   the 5 live shops had them, and staff in the other 4 were refused on every
--   Business screen that checks rights.
--
--   This change gives every role sensible defaults, used whenever a shop has
--   not set its own:
--     owner     everything
--     manager   bills, ledger, stock, team (no deleting, no payroll changes)
--     accounts  bills, ledger, reports; stock read-only; no team, no settings
--     staff     make bills and ledger entries, see and adjust stock; nothing else
--     viewer    read-only
--   A shop's own settings, and a person's own permissions, still come first.
--   Older names map down, never up: accountant -> accounts, supervisor and
--   employee -> staff. Any other name gets nothing.
--   Only the shop's real owner gets owner rights: a staff record that merely
--   says 'owner' is treated as a manager (also when the shop has its own
--   'owner' settings).
--   get_biz_permissions now answers exactly what check_biz_permission allows:
--   a person's own permissions replace their role's area by area.
--
--   The same table is in src/lib/biz-roles.js; a test checks they match.
--
--   It also adds the one-row-per-person-per-month rule payroll_records needs.
--   The payroll screen saved with that rule assumed, so every save failed:
--   the live table has 0 rows. No duplicates exist, so adding it is safe.
--
-- Who can call these functions is unchanged: the existing guard (the caller
-- must be the person asked about, the owner, or an active member) is kept.
--
-- Running it twice is safe.
--
-- Undo:
--   re-create check_biz_permission and get_biz_permissions from
--   supabase/schema/live-baseline.sql, then
--   drop function if exists public.biz_default_role_permissions(text);
--   alter table public.payroll_records drop constraint if exists payroll_records_member_period_key;

create or replace function public.biz_default_role_permissions(p_role text)
 returns jsonb
 language sql
 immutable
 set search_path to 'public'
as $function$
  select case
    case lower(coalesce(p_role, ''))
      when 'accountant' then 'accounts'
      when 'supervisor' then 'staff'
      when 'employee'   then 'staff'
      else lower(coalesce(p_role, ''))
    end
    when 'owner' then '{"team":{"view":true,"create":true,"edit":true,"delete":true},"ledger":{"view":true,"create":true,"edit":true,"delete":true,"export":true,"approve":true},"billing":{"view":true,"create":true,"edit":true,"delete":true,"export":true,"approve":true},"payroll":{"view":true,"create":true,"edit":true,"approve":true},"reports":{"view":true,"export":true},"settings":{"view":true,"edit":true},"inventory":{"view":true,"create":true,"edit":true,"delete":true}}'::jsonb
    when 'manager' then '{"team":{"view":true,"create":false,"edit":true,"delete":false},"ledger":{"view":true,"create":true,"edit":true,"delete":false,"export":true,"approve":true},"billing":{"view":true,"create":true,"edit":true,"delete":false,"export":false,"approve":false},"payroll":{"view":true,"create":false,"edit":false,"approve":false},"reports":{"view":true,"export":true},"settings":{"view":true,"edit":false},"inventory":{"view":true,"create":true,"edit":true,"delete":false}}'::jsonb
    when 'accounts' then '{"team":{"view":false,"create":false,"edit":false,"delete":false},"ledger":{"view":true,"create":true,"edit":true,"delete":false,"export":true,"approve":false},"billing":{"view":true,"create":true,"edit":true,"delete":false,"export":true,"approve":false},"payroll":{"view":true,"create":false,"edit":false,"approve":false},"reports":{"view":true,"export":true},"settings":{"view":false,"edit":false},"inventory":{"view":true,"create":false,"edit":false,"delete":false}}'::jsonb
    when 'staff' then '{"team":{"view":false,"create":false,"edit":false,"delete":false},"ledger":{"view":false,"create":true,"edit":false,"delete":false,"export":false,"approve":false},"billing":{"view":false,"create":true,"edit":false,"delete":false,"export":false,"approve":false},"payroll":{"view":false,"create":false,"edit":false,"approve":false},"reports":{"view":false,"export":false},"settings":{"view":false,"edit":false},"inventory":{"view":true,"create":false,"edit":true,"delete":false}}'::jsonb
    when 'viewer' then '{"team":{"view":false,"create":false,"edit":false,"delete":false},"ledger":{"view":true,"create":false,"edit":false,"delete":false,"export":false,"approve":false},"billing":{"view":true,"create":false,"edit":false,"delete":false,"export":false,"approve":false},"payroll":{"view":false,"create":false,"edit":false,"approve":false},"reports":{"view":true,"export":false},"settings":{"view":false,"edit":false},"inventory":{"view":true,"create":false,"edit":false,"delete":false}}'::jsonb
    else '{}'::jsonb
  end;
$function$;

comment on function public.biz_default_role_permissions(text) is
  'Default Business permissions for an access role, used when a shop has no role settings of its own. Mirrors src/lib/biz-roles.js.';

-- check_biz_permission: unchanged except that a missing shop template now
-- falls back to the role defaults instead of refusing.
create or replace function public.check_biz_permission(p_user_id uuid, p_workspace_id uuid, p_resource text, p_action text)
 returns boolean
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
DECLARE
  v_member_permissions  jsonb;
  v_access_role         text;
  v_template_permissions jsonb;
  v_effective           jsonb;
  v_workspace_owner     uuid;
BEGIN
  if auth.uid() is not null
     and auth.uid() <> p_user_id
     and not exists (
       select 1 from business_workspaces w
        where w.id = p_workspace_id
          and w.owner_user_id = auth.uid()
     )
     and not exists (
       select 1 from business_members m
        where m.workspace_id = p_workspace_id
          and m.user_id = auth.uid()
          and m.status = 'active'
     ) then
    raise exception 'not authorized: caller is not a member of this workspace'
      using errcode = '42501';
  end if;

  SELECT owner_user_id INTO v_workspace_owner
  FROM business_workspaces
  WHERE id = p_workspace_id;

  IF v_workspace_owner = p_user_id THEN
    RETURN true;
  END IF;

  SELECT access_role, permissions
  INTO v_access_role, v_member_permissions
  FROM business_members
  WHERE workspace_id = p_workspace_id
    AND user_id = p_user_id
    AND status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  -- Only the shop's real owner has owner rights. A staff record that merely
  -- says 'owner' is treated as a manager, for the shop's settings and the
  -- defaults alike.
  IF lower(btrim(coalesce(v_access_role, ''))) = 'owner' THEN
    v_access_role := 'manager';
  END IF;

  IF v_member_permissions IS NOT NULL
     AND v_member_permissions != '{}'::jsonb
     AND v_member_permissions ? p_resource
  THEN
    v_effective := v_member_permissions;
  ELSE
    SELECT permissions INTO v_template_permissions
    FROM biz_role_templates
    WHERE workspace_id = p_workspace_id
      AND role_name = v_access_role;

    IF NOT FOUND THEN
      v_template_permissions := biz_default_role_permissions(v_access_role);
    END IF;
    v_effective := v_template_permissions;
  END IF;

  RETURN COALESCE(
    (v_effective -> p_resource -> p_action)::text::boolean,
    false
  );
END;
$function$;

-- get_biz_permissions: the owner, and a member whose shop has no template,
-- now get the role defaults instead of an empty set.
create or replace function public.get_biz_permissions(p_user_id uuid, p_workspace_id uuid)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
DECLARE
  v_access_role          text;
  v_member_permissions   jsonb;
  v_template_permissions jsonb;
  v_workspace_owner      uuid;
BEGIN
  if auth.uid() is not null
     and auth.uid() <> p_user_id
     and not exists (
       select 1 from business_workspaces w
        where w.id = p_workspace_id
          and w.owner_user_id = auth.uid()
     )
     and not exists (
       select 1 from business_members m
        where m.workspace_id = p_workspace_id
          and m.user_id = auth.uid()
          and m.status = 'active'
     ) then
    raise exception 'not authorized: caller is not a member of this workspace'
      using errcode = '42501';
  end if;

  SELECT owner_user_id INTO v_workspace_owner
  FROM business_workspaces
  WHERE id = p_workspace_id;

  IF v_workspace_owner = p_user_id THEN
    SELECT permissions INTO v_template_permissions
    FROM biz_role_templates
    WHERE workspace_id = p_workspace_id AND role_name = 'owner'
    LIMIT 1;
    RETURN COALESCE(v_template_permissions, biz_default_role_permissions('owner'));
  END IF;

  SELECT access_role, permissions
  INTO v_access_role, v_member_permissions
  FROM business_members
  WHERE workspace_id = p_workspace_id
    AND user_id = p_user_id
    AND status = 'active'
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN '{}'::jsonb;
  END IF;

  IF lower(btrim(coalesce(v_access_role, ''))) = 'owner' THEN
    v_access_role := 'manager';
  END IF;

  SELECT permissions INTO v_template_permissions
  FROM biz_role_templates
  WHERE workspace_id = p_workspace_id AND role_name = v_access_role;
  v_template_permissions := COALESCE(v_template_permissions, biz_default_role_permissions(v_access_role));

  -- A person's own permissions replace their role's, one area at a time,
  -- exactly as check_biz_permission decides (it used to return only the
  -- person's own areas, so screens hid what the server allowed).
  IF v_member_permissions IS NOT NULL AND jsonb_typeof(v_member_permissions) = 'object' THEN
    RETURN v_template_permissions || v_member_permissions;
  END IF;
  RETURN v_template_permissions;
END;
$function$;

-- One payroll record per person per month (the payroll screen relies on it).
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'payroll_records_member_period_key'
       and conrelid = 'public.payroll_records'::regclass
  ) then
    alter table public.payroll_records
      add constraint payroll_records_member_period_key
      unique (workspace_id, member_id, pay_period_start);
  end if;
end $$;
