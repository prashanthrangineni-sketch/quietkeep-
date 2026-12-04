-- 4 December 2026 - "Find & Connect" always said "User not found".
--
-- Plain words:
--   To send a connection request, QuietKeep has to find the other person's account from the
--   email or @handle you typed. It looked them up in "profiles" while signed in as YOU, and
--   the privacy rules (rightly) only let you see your own profile - so nobody was ever found.
--   Two more faults on the same path: profiles has no email column at all (emails live in
--   the sign-in table), and the request used the profile's own row id instead of the
--   person's account id.
--
-- Fix: one narrow look-up function. Given an exact email or an exact @handle, it returns only
-- that person's account id - no name, no email, no profile - or nothing.
--   * only signed-in callers can run it (signed-out visitors and the public cannot);
--   * exact match only (email ignoring upper/lower case; handle ignoring a leading "@" and
--     upper/lower case) - no partial matches, so it cannot be used to list people;
--   * if a handle matches more than one account (only possible with different upper/lower
--     case) it returns nothing rather than guess;
--   * it never reads any other column or table.
-- No rows change. Running this file twice is safe.
--
-- Undo:
--   drop function if exists public.find_connect_user(text, text);

create or replace function public.find_connect_user(p_email text default null, p_handle text default null)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(btrim(coalesce(p_email, '')));
  v_handle text := lower(btrim(coalesce(p_handle, '')));
  v_ids    uuid[];
begin
  -- Signed-in people only.
  if auth.uid() is null then
    return null;
  end if;

  if v_email <> '' then
    -- A real address shape only; anything else is not looked up.
    if length(v_email) > 254 or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      return null;
    end if;
    select array_agg(u.id) into v_ids
      from auth.users u
     where lower(u.email) = v_email;
  elsif v_handle <> '' then
    v_handle := ltrim(v_handle, '@');
    if v_handle = '' or length(v_handle) > 64 then
      return null;
    end if;
    select array_agg(p.user_id) into v_ids
      from public.profiles p
     where lower(p.qk_handle) = v_handle
       and p.user_id is not null;
  else
    return null;
  end if;

  if v_ids is null or array_length(v_ids, 1) <> 1 then
    return null;
  end if;
  return v_ids[1];
end;
$$;

comment on function public.find_connect_user(text, text) is
  'Find & Connect: exact email or @handle -> that account id only (or null). Signed-in callers only. 4 Dec 2026.';

revoke all on function public.find_connect_user(text, text) from public;
revoke all on function public.find_connect_user(text, text) from anon;
grant execute on function public.find_connect_user(text, text) to authenticated;
grant execute on function public.find_connect_user(text, text) to service_role;
