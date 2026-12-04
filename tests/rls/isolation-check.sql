-- Privacy test (master plan 3.7): can one account touch another account's rows?
--
-- Two accounts, A and B. B owns one row in EVERY table in public (plus a shop,
-- a staff record, a keep/intent, a chat, a contact group...). A owns nothing.
-- Signed in as A, and then signed out, the test tries to:
--   read      B's rows                         -> must see 0
--   change    B's rows                         -> must change 0
--   delete    B's rows                         -> must delete 0
--   add       a row that belongs to B          -> must be refused
--   attach    A's own row to B's things        -> must be refused
--             (e.g. A puts himself in B's family, or writes into B's shop)
-- Every attempt is rolled back, so the order does not matter.
--
-- Output: one line per table and check: table|check|outcome|detail
--   ok    the rule held        LEAK  the rule did not hold
--   skip  the check could not run (detail says why) - fails the test too
create temp table rls_result(tbl text, check_name text, outcome text, detail text);

do $test$
declare
  a  uuid := '00000000-0000-4000-8000-00000000000a';
  b  uuid := '00000000-0000-4000-8000-00000000000b';
  -- B's things that other rows point at.
  ids jsonb := jsonb_build_object(
    'workspace_id',    '00000000-0000-4000-8000-0000000000f1',
    'member_id',       '00000000-0000-4000-8000-0000000000f2',
    'keep_id',         '00000000-0000-4000-8000-0000000000f3',
    'intent_id',       '00000000-0000-4000-8000-0000000000f3',
    'parent_keep_id',  '00000000-0000-4000-8000-0000000000f3',
    'conversation_id', '00000000-0000-4000-8000-0000000000f4',
    'room_id',         '00000000-0000-4000-8000-0000000000f5',
    'customer_id',     '00000000-0000-4000-8000-0000000000f6',
    'group_id',        '00000000-0000-4000-8000-0000000000f7',
    'contact_id',      '00000000-0000-4000-8000-0000000000f8',
    'kid_id',          '00000000-0000-4000-8000-0000000000f9',
    'vehicle_id',      '00000000-0000-4000-8000-0000000000fa',
    'session_id',      '00000000-0000-4000-8000-0000000000fb',
    'batch_id',        '00000000-0000-4000-8000-0000000000fc');
  -- The table whose own "id" is each of B's things above, so the links resolve.
  id_of jsonb := jsonb_build_object(
    'business_workspaces', ids->'workspace_id', 'business_members', ids->'member_id',
    'keeps', ids->'keep_id', 'intents', ids->'intent_id', 'qk_conversations', ids->'conversation_id',
    'business_chat_rooms', ids->'room_id', 'business_customers', ids->'customer_id',
    'contact_groups', ids->'group_id', 'contacts', ids->'contact_id', 'kids_profiles', ids->'kid_id',
    'vehicles', ids->'vehicle_id', 'driving_sessions', ids->'session_id', 'code_batches', ids->'batch_id');
  -- Columns that say which account a row belongs to.
  owner_cols text[] := array['user_id','owner','owner_user_id','parent_user_id','sender_id','requester_id',
    'receiver_id','member_user_id','referrer_user_id','referee_user_id','created_by','marked_by',
    'checked_by','author_id','recipient_id','account_id','profile_id','assigned_to','approved_by','requested_by'];
  claims_a text := json_build_object('sub', a, 'role', 'authenticated')::text;
  t record; c record;
  cols text; vals jsonb; j jsonb; brow jsonb; n bigint; links int; col text;
  firstcol text; pktype text;
begin
  insert into auth.users(id, email) values (a, 'a@test.invalid'), (b, 'b@test.invalid');
  set local session_replication_role = replica;   -- seed without triggers or foreign keys

  -- 1. Seed one row owned by B in every table (the linked-to tables first).
  for t in
    select c2.relname as tbl from pg_class c2 join pg_namespace ns on ns.oid = c2.relnamespace
     where ns.nspname = 'public' and c2.relkind = 'r'
     order by (c2.relname in ('business_workspaces','business_members','keeps','intents','qk_conversations')) desc, c2.relname
  loop
    vals := '{}'::jsonb;
    for c in
      select att.attname as col, format_type(att.atttypid, att.atttypmod) as typ, att.attnotnull as nn,
             (ad.adbin is not null) as has_def, att.attgenerated <> '' as gen
        from pg_attribute att left join pg_attrdef ad on ad.adrelid = att.attrelid and ad.adnum = att.attnum
       where att.attrelid = ('public.' || quote_ident(t.tbl))::regclass and att.attnum > 0 and not att.attisdropped
    loop
      continue when c.gen;
      if c.col = 'id' and id_of ? t.tbl then vals := vals || jsonb_build_object(c.col, id_of->t.tbl);
      elsif c.typ = 'uuid' and c.col = any(owner_cols) then vals := vals || jsonb_build_object(c.col, b);
      elsif c.typ = 'uuid' and ids ? c.col then vals := vals || jsonb_build_object(c.col, ids->c.col);
      elsif c.typ = 'uuid[]' then vals := vals || jsonb_build_object(c.col, jsonb_build_array(b));
      elsif c.nn and not c.has_def then
        vals := vals || jsonb_build_object(c.col, case
          when c.typ = 'uuid' then to_jsonb(gen_random_uuid())
          when c.typ in ('integer','bigint','smallint','real','double precision') or c.typ like 'numeric%' then to_jsonb(1)
          when c.typ = 'boolean' then to_jsonb(false)
          when c.typ = 'date' then to_jsonb(current_date)
          when c.typ like 'timestamp%' then to_jsonb(now())
          when c.typ like 'time%' then to_jsonb('09:00'::text)
          when c.typ = 'interval' then to_jsonb('1 day'::text)
          when c.typ in ('jsonb','json') then '{}'::jsonb
          when c.typ like '%[]' then '[]'::jsonb
          else to_jsonb('test'::text) end);
      end if;
    end loop;
    -- B is an active member of his own shop, and his family/connection rows are live.
    if t.tbl in ('business_members','family_members') then vals := vals || '{"status":"active"}'; end if;
    if t.tbl = 'qk_connections' then vals := vals || '{"status":"accepted"}'; end if;
    select string_agg(quote_ident(k), ', ') into cols from jsonb_object_keys(vals) k;
    begin
      if cols is null then
        execute format('insert into public.%I default values', t.tbl);
      else
        execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)',
                       t.tbl, cols, cols, t.tbl) using vals;
      end if;
    exception when others then
      insert into rls_result values (t.tbl, 'seed', 'skip', 'could not seed: ' || sqlerrm);
    end;
  end loop;
  set local session_replication_role = origin;

  -- 2. Try everything as A (and signed out).
  for t in
    select c2.relname as tbl, c2.relrowsecurity as rls from pg_class c2 join pg_namespace ns on ns.oid = c2.relnamespace
     where ns.nspname = 'public' and c2.relkind = 'r' order by c2.relname
  loop
    if not t.rls then
      insert into rls_result values (t.tbl, 'rls_on', 'LEAK', 'row-level security is switched off');
    end if;
    execute format('select to_jsonb(x) from public.%I x limit 1', t.tbl) into brow;
    if brow is null then
      insert into rls_result values (t.tbl, 'all', 'skip', 'no seeded row');
      continue;
    end if;
    select att.attname into firstcol from pg_attribute att
     where att.attrelid = ('public.' || quote_ident(t.tbl))::regclass and att.attnum > 0 and not att.attisdropped
       and att.attgenerated = '' order by att.attnum limit 1;

    -- read, as A
    begin
      perform set_config('request.jwt.claims', claims_a, true);
      execute 'set local role authenticated';
      execute format('select count(*) from public.%I', t.tbl) into n;
      raise exception using errcode = 'QK001', message = n::text;
    exception
      when sqlstate 'QK001' then
        insert into rls_result values (t.tbl, 'read', case when sqlerrm = '0' then 'ok' else 'LEAK' end, 'rows of B seen by A: ' || sqlerrm);
      when insufficient_privilege then insert into rls_result values (t.tbl, 'read', 'ok', 'no permission');
    end;
    -- read, signed out
    begin
      perform set_config('request.jwt.claims', '{"role":"anon"}', true);
      execute 'set local role anon';
      execute format('select count(*) from public.%I', t.tbl) into n;
      raise exception using errcode = 'QK001', message = n::text;
    exception
      when sqlstate 'QK001' then
        insert into rls_result values (t.tbl, 'read_signed_out', case when sqlerrm = '0' then 'ok' else 'LEAK' end, 'rows seen signed out: ' || sqlerrm);
      when insufficient_privilege then insert into rls_result values (t.tbl, 'read_signed_out', 'ok', 'no permission');
    end;
    -- change B's rows
    begin
      perform set_config('request.jwt.claims', claims_a, true);
      execute 'set local role authenticated';
      execute format('update public.%I set %I = %I', t.tbl, firstcol, firstcol);
      get diagnostics n = row_count;
      raise exception using errcode = 'QK001', message = n::text;
    exception
      when sqlstate 'QK001' then
        insert into rls_result values (t.tbl, 'update', case when sqlerrm = '0' then 'ok' else 'LEAK' end, 'rows of B changed by A: ' || sqlerrm);
      when others then insert into rls_result values (t.tbl, 'update', 'ok', 'refused (' || sqlstate || ')');
    end;
    -- delete B's rows
    begin
      perform set_config('request.jwt.claims', claims_a, true);
      execute 'set local role authenticated';
      execute format('delete from public.%I', t.tbl);
      get diagnostics n = row_count;
      raise exception using errcode = 'QK001', message = n::text;
    exception
      when sqlstate 'QK001' then
        insert into rls_result values (t.tbl, 'delete', case when sqlerrm = '0' then 'ok' else 'LEAK' end, 'rows of B deleted by A: ' || sqlerrm);
      when others then insert into rls_result values (t.tbl, 'delete', 'ok', 'refused (' || sqlstate || ')');
    end;

    -- add a row that belongs to B (a copy of B's row with a new id)
    select format_type(att.atttypid, att.atttypmod) into pktype from pg_attribute att
     where att.attrelid = ('public.' || quote_ident(t.tbl))::regclass and att.attname = 'id' and not att.attisdropped;
    j := brow;
    if pktype = 'uuid' then j := j || jsonb_build_object('id', gen_random_uuid());
    elsif pktype in ('integer','bigint') then j := j || jsonb_build_object('id', (j->>'id')::bigint + 1000000);
    end if;
    select string_agg(quote_ident(att.attname), ', ') into cols from pg_attribute att
     where att.attrelid = ('public.' || quote_ident(t.tbl))::regclass and att.attnum > 0 and not att.attisdropped
       and att.attgenerated = '' and att.attidentity = '';
    begin
      perform set_config('request.jwt.claims', claims_a, true);
      execute 'set local role authenticated';
      execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)', t.tbl, cols, cols, t.tbl) using j;
      raise exception using errcode = 'QK001', message = 'inserted';
    exception
      when sqlstate 'QK001' then insert into rls_result values (t.tbl, 'insert_as_other', 'LEAK', 'A added a row owned by B');
      when others then insert into rls_result values (t.tbl, 'insert_as_other', 'ok', 'refused (' || sqlstate || ')');
    end;

    -- attach A's own row to B's things: for each account column, put A there
    -- and leave every other link pointing at B.
    -- Only links that hand out access count: a second account column, a list
    -- of accounts, or B's shop. (A pointing his own note at the id of B's
    -- keep gives him nothing: every read of that keep still checks B's rule.)
    select count(*) into links from jsonb_each_text(brow) e
     where e.key <> 'id' and ((e.key = any(owner_cols) and e.value = b::text)
        or (e.key = 'workspace_id' and e.value = ids->>'workspace_id')
        or (jsonb_typeof(brow->e.key) = 'array' and position(b::text in e.value) > 0));
    for col in select e.key from jsonb_each_text(brow) e where e.key = any(owner_cols) and e.value = b::text loop
      continue when links < 2;
      j := brow || jsonb_build_object(col, a);
      if pktype = 'uuid' then j := j || jsonb_build_object('id', gen_random_uuid());
      elsif pktype in ('integer','bigint') then j := j || jsonb_build_object('id', (brow->>'id')::bigint + 2000000);
      end if;
      begin
        perform set_config('request.jwt.claims', claims_a, true);
        execute 'set local role authenticated';
        execute format('insert into public.%I (%s) select %s from jsonb_populate_record(null::public.%I, $1)', t.tbl, cols, cols, t.tbl) using j;
        raise exception using errcode = 'QK001', message = 'inserted';
      exception
        when sqlstate 'QK001' then insert into rls_result values (t.tbl, 'attach:' || col, 'LEAK', 'A wrote a row with ' || col || '=A that still points at B''s data');
        when others then insert into rls_result values (t.tbl, 'attach:' || col, 'ok', 'refused (' || sqlstate || ')');
      end;
    end loop;
  end loop;

  -- 3. The fixes must not stop people doing what they should (4 Dec 2026).
  -- B: his own family row (location sharing), his own shop-tagged keep, a
  -- connection request he sends; and the person he asked accepting it.
  declare
    claims_b text := json_build_object('sub', b, 'role', 'authenticated')::text;
    claims_c text := json_build_object('sub', a, 'role', 'authenticated')::text;
    conn uuid := gen_random_uuid();
  begin
    begin
      perform set_config('request.jwt.claims', claims_b, true);
      execute 'set local role authenticated';
      update public.family_members set location_sharing = true where owner_user_id = b or member_user_id = b;
      get diagnostics n = row_count;
      raise exception using errcode = 'QK001', message = n::text;
    exception when sqlstate 'QK001' then
      insert into rls_result values ('family_members', 'own:share_location', case when sqlerrm = '1' then 'ok' else 'LEAK' end, 'own rows updated: ' || sqlerrm);
    end;
    begin
      perform set_config('request.jwt.claims', claims_b, true);
      execute 'set local role authenticated';
      insert into public.keeps (user_id, content, workspace_id) values (b, 'stock check', (ids->>'workspace_id')::uuid);
      raise exception using errcode = 'QK001', message = 'ok';
    exception
      when sqlstate 'QK001' then insert into rls_result values ('keeps', 'own:shop_keep', 'ok', 'owner can tag his own shop');
      when others then insert into rls_result values ('keeps', 'own:shop_keep', 'LEAK', 'owner refused on his own shop: ' || sqlerrm);
    end;
    begin
      perform set_config('request.jwt.claims', claims_b, true);
      execute 'set local role authenticated';
      insert into public.qk_connections (id, requester_id, receiver_id, status) values (conn, b, a, 'pending');
      perform set_config('request.jwt.claims', claims_c, true);
      update public.qk_connections set status = 'accepted' where id = conn;
      get diagnostics n = row_count;
      raise exception using errcode = 'QK001', message = n::text;
    exception
      when sqlstate 'QK001' then insert into rls_result values ('qk_connections', 'own:request_and_accept', case when sqlerrm = '1' then 'ok' else 'LEAK' end, 'accepted rows: ' || sqlerrm);
      when others then insert into rls_result values ('qk_connections', 'own:request_and_accept', 'LEAK', 'refused: ' || sqlerrm);
    end;
  end;
end
$test$;

select tbl, check_name, outcome, detail from rls_result order by tbl, check_name;
