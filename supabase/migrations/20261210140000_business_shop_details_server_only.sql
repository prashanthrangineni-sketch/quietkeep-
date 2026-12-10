-- 20261210140000_business_shop_details_server_only.sql
-- QuietKeep Business readiness item 7: shop set-up through the server.
-- NOT applied by the engineering thread: the Consoles thread applies it,
-- and only AFTER the pull request that adds it is merged and live (the
-- Shop details screen must already save through the server, or saving it
-- would stop working).
--
-- Before this, a shop owner's phone could write its own business_workspaces
-- row directly, any column included: plan, accuracy score, closing figures,
-- slug. The app now creates and edits shops only through
--   /api/business/workspace/create   (new shop + its owner's staff row)
--   /api/business/workspace          (edit: only the shop details a
--                                     shopkeeper may set; see
--                                     src/lib/shop-details.js)
-- which use the server key. Signed-in users keep reading their shop as
-- before (the row rules are unchanged); they can no longer insert or update
-- it themselves. Nothing in the database itself writes this table as a
-- signed-in user (checked on the live database, 10 Dec 2026).
--
-- Also: one staff row per person per shop. Two set-up calls at the same
-- moment (two tabs, the navbar's repair and a repeat create) could each add
-- the owner's staff row. No duplicates existed on the live database on
-- 10 Dec 2026 (checked), so the rule can be added as is. Invites not yet
-- accepted (user_id empty) can be created as before; claiming them at
-- sign-in goes row by row and skips a shop the person is already in
-- (claim-membership), and a second invite to the same shop answers 409
-- (accept-invite). The server treats "already
-- there" (23505) as success (ensureOwnerRow in src/lib/shop-details.js).
-- Safe to run twice.

revoke insert, update on public.business_workspaces from anon, authenticated;

create unique index if not exists business_members_workspace_user_key
  on public.business_members (workspace_id, user_id)
  where user_id is not null;
