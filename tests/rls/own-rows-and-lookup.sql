-- Extra privacy checks (4 Dec 2026), run by scripts/rls/run-rls-test.sh after the
-- isolation check. Each block raises an error (and fails the run) if a rule breaks.
-- Everything runs inside one transaction that is rolled back.
--
--  A. Find & Connect look-up (find_connect_user): exact email or @handle -> account id only;
--     signed-out callers get nothing; partial text finds nothing.
--  B. user_settings: a signed-in person can add and change THEIR OWN row (ordinary columns),
--     cannot write the server-only voice-clone/consent columns, cannot touch another's row.
--  C. voice_profile_consents: server-only writes (cloned-voice safeguard); own row readable.
begin;
insert into auth.users(id, email) values
  ('00000000-0000-4000-8000-0000000000c1', 'Asha.Rao@Example.com'),
  ('00000000-0000-4000-8000-0000000000c2', 'ravi@example.com'),
  ('00000000-0000-4000-8000-0000000000c3', 'r3@example.com'),
  ('00000000-0000-4000-8000-0000000000c4', 'r4@example.com');
set local session_replication_role = replica;
insert into public.profiles(id, user_id, qk_handle) values
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000000c2', 'ravi_k'),
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000000c3', 'Twin'),
  (gen_random_uuid(), '00000000-0000-4000-8000-0000000000c4', 'twin');
insert into public.user_settings(user_id) values ('00000000-0000-4000-8000-0000000000c2');
insert into public.voice_profile_consents(user_id) values ('00000000-0000-4000-8000-0000000000c1');
set local session_replication_role = origin;

-- ── A. signed out ────────────────────────────────────────────────────────────
set local role anon;
set local request.jwt.claims = '{"role":"anon"}';
do $$ begin
  begin
    perform public.find_connect_user('ravi@example.com', null);
    raise exception 'A0 FAIL: signed-out caller could run find_connect_user';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ── A. signed in as c1 ───────────────────────────────────────────────────────
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}';
do $$
declare r uuid;
begin
  -- The bug: reading another person's profile directly finds nothing (privacy rules).
  if exists (select 1 from public.profiles where qk_handle = 'ravi_k') then
    raise exception 'A1 FAIL: another person''s profile is readable directly';
  end if;
  r := public.find_connect_user('ravi@example.com', null);
  if r is distinct from '00000000-0000-4000-8000-0000000000c2' then raise exception 'A2 FAIL: exact email not found (%).', r; end if;
  r := public.find_connect_user('  RAVI@Example.COM ', null);
  if r is distinct from '00000000-0000-4000-8000-0000000000c2' then raise exception 'A3 FAIL: email case/space not ignored'; end if;
  r := public.find_connect_user(null, '@ravi_k');
  if r is distinct from '00000000-0000-4000-8000-0000000000c2' then raise exception 'A4 FAIL: @handle not found'; end if;
  r := public.find_connect_user(null, 'RAVI_K');
  if r is distinct from '00000000-0000-4000-8000-0000000000c2' then raise exception 'A5 FAIL: handle case not ignored'; end if;
  if public.find_connect_user('ravi@', null) is not null then raise exception 'A6 FAIL: partial email matched'; end if;
  if public.find_connect_user(null, 'ravi') is not null then raise exception 'A7 FAIL: partial handle matched'; end if;
  if public.find_connect_user(null, '%') is not null then raise exception 'A8 FAIL: wildcard matched'; end if;
  if public.find_connect_user('nobody@example.com', null) is not null then raise exception 'A9 FAIL: unknown email matched'; end if;
  if public.find_connect_user(null, 'twin') is not null then raise exception 'A10 FAIL: ambiguous handle returned an account'; end if;
  if public.find_connect_user(null, null) is not null then raise exception 'A11 FAIL: empty input returned an account'; end if;
end $$;

-- ── B. user_settings, signed in as c1 ────────────────────────────────────────
do $$
begin
  -- Add own row (as the settings screen does: insert .. on conflict (user_id) do update).
  insert into public.user_settings(user_id, voice_language, voice_tone, theme_preference, settings)
    values ('00000000-0000-4000-8000-0000000000c1', 'te-IN', 'warm', 'dark', '{"a":1}')
    on conflict (user_id) do update set voice_language = excluded.voice_language, settings = excluded.settings;
  -- Same again: now it is an update of the existing row.
  insert into public.user_settings(user_id, voice_language, settings)
    values ('00000000-0000-4000-8000-0000000000c1', 'hi-IN', '{"a":2}')
    on conflict (user_id) do update set voice_language = excluded.voice_language, settings = excluded.settings;
  update public.user_settings set wake_word = 'aaria' where user_id = '00000000-0000-4000-8000-0000000000c1';
  if (select voice_language from public.user_settings where user_id = '00000000-0000-4000-8000-0000000000c1') <> 'hi-IN' then
    raise exception 'B1 FAIL: own settings row not saved';
  end if;
  -- Server-only columns stay server-only.
  begin
    update public.user_settings set consent_no_deception = true where user_id = '00000000-0000-4000-8000-0000000000c1';
    raise exception 'B2 FAIL: consent column writable from the browser';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.user_settings set elevenlabs_voice_id = 'x' where user_id = '00000000-0000-4000-8000-0000000000c1';
    raise exception 'B3 FAIL: cloned voice id writable from the browser';
  exception when insufficient_privilege then null;
  end;
  -- Another person's row: invisible to change, refused to add.
  update public.user_settings set voice_language = 'en-IN' where user_id = '00000000-0000-4000-8000-0000000000c2';
  if exists (select 1 from public.user_settings where user_id = '00000000-0000-4000-8000-0000000000c2') then
    raise exception 'B4 FAIL: another person''s settings row is visible';
  end if;
  begin
    insert into public.user_settings(user_id) values ('00000000-0000-4000-8000-0000000000c3');
    raise exception 'B5 FAIL: added a settings row for another person';
  exception when insufficient_privilege then null;
  end;
end $$;

-- ── C. voice_profile_consents, signed in as c1 ───────────────────────────────
do $$
begin
  if not exists (select 1 from public.voice_profile_consents where user_id = '00000000-0000-4000-8000-0000000000c1') then
    raise exception 'C1 FAIL: own consent record not readable';
  end if;
  begin
    update public.voice_profile_consents set consent_no_deception = true where user_id = '00000000-0000-4000-8000-0000000000c1';
    raise exception 'C2 FAIL: consent record writable from the browser';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- ── C. the server key can still write consent records ────────────────────────
set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';
do $$
begin
  insert into public.voice_profile_consents(user_id, consent_own_or_permitted)
    values ('00000000-0000-4000-8000-0000000000c2', true)
    on conflict (user_id) do update set consent_own_or_permitted = excluded.consent_own_or_permitted;
  update public.user_settings set consent_no_deception = true where user_id = '00000000-0000-4000-8000-0000000000c2';
  if public.find_connect_user('ravi@example.com', null) is not null then
    raise exception 'A12 FAIL: look-up answered a caller with no signed-in account';
  end if;
end $$;
reset role;

select 'own-rows-and-lookup: all checks held';
rollback;
