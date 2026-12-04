-- 4 December 2026 - Who may write their own settings and voice-consent rows.
--
-- Plain words:
--   Report: signed-in people "cannot insert/update" their rows in user_settings and
--   voice_profile_consents. Checked on the live database (read-only) on 4 Dec 2026:
--     * Own-row rules (policies) ALREADY exist on both tables, for read, add and change.
--       No policy is missing.
--     * user_settings: signed-in people may add/change their OWN row in every ordinary
--       column (language, tone, theme, notifications, phone, WhatsApp, e-mail, calendar,
--       wake word, settings...). Seven voice-clone columns (cloned voice id and the three
--       consent ticks with their times) are deliberately writable only by the server, after
--       it has checked all three consent boxes (card AG-AARIA-24, 24 Oct 2026). A direct
--       write naming one of those seven is refused - on purpose.
--     * voice_profile_consents: deliberately written only by the server (same card), so a
--       person cannot fake a consent record for a cloned voice from the browser. Signed-in
--       people can read and delete their own record.
--   What WAS wrong:
--     1. The permission to write the ordinary columns lives only on the live database. The
--        repo's copy of the live structure (supabase/schema/live-baseline.sql) does not carry
--        column-level permissions, so every database rebuilt from the repo - including the
--        privacy test - refuses ALL settings writes. This file states those permissions, so
--        a rebuilt database behaves like live.
--     2. The fingerprint-lock switch (src/lib/biometricLock.ts) saved without saying which
--        row it meant, so for anyone who already had a settings row the save failed with
--        "duplicate key" - fixed in the app code in the same pull request.
--
-- On the live database this file changes nothing that is not already true (the grants are
-- re-stated, the rules re-created identically scoped). No rows change. Running it twice is safe.
--
-- Undo: nothing to undo on live (it re-states what is there). On a rebuilt database:
--   revoke insert, update on public.user_settings from authenticated;

-- 1. user_settings: own row, ordinary columns only (same list as 20261024_cloned_voice_safeguards.sql).
revoke insert, update on public.user_settings from anon;
revoke insert, update on public.user_settings from authenticated;
grant insert (id, user_id, voice_input_enabled, voice_language, voice_tone, created_at, updated_at, settings,
  notification_settings, preferred_language, theme_preference, push_enabled, push_subscription,
  action_window_start, action_window_end, avg_response_hours, phone_number, whatsapp_enabled, email_address,
  email_enabled, onesignal_player_id, fcm_token, calendar_refresh_token, calendar_enabled, google_access_token,
  google_token_expires_at, whatsapp_provider, wake_word, wake_mode_enabled)
  on public.user_settings to authenticated;
grant update (id, user_id, voice_input_enabled, voice_language, voice_tone, created_at, updated_at, settings,
  notification_settings, preferred_language, theme_preference, push_enabled, push_subscription,
  action_window_start, action_window_end, avg_response_hours, phone_number, whatsapp_enabled, email_address,
  email_enabled, onesignal_player_id, fcm_token, calendar_refresh_token, calendar_enabled, google_access_token,
  google_token_expires_at, whatsapp_provider, wake_word, wake_mode_enabled)
  on public.user_settings to authenticated;
grant select, insert, update, delete on public.user_settings to service_role;

-- Own-row rules, stated in full (the update rule now also checks the row stays yours).
alter table public.user_settings enable row level security;
drop policy if exists user_settings_insert_own on public.user_settings;
create policy user_settings_insert_own on public.user_settings
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists user_settings_update_own on public.user_settings;
create policy user_settings_update_own on public.user_settings
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
drop policy if exists user_settings_select_own on public.user_settings;
create policy user_settings_select_own on public.user_settings
  for select to authenticated using ((select auth.uid()) = user_id);

-- 2. voice_profile_consents: server-only writes stay (AG-AARIA-24). Restated so a rebuilt
--    database matches live; the own-row read/delete rules are unchanged.
revoke insert, update on public.voice_profile_consents from anon, authenticated;
grant select, insert, update, delete on public.voice_profile_consents to service_role;
