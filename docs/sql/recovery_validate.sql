-- POCO Operations Recovery baseline integration checks.
-- ONLY run against NEW project ftqhajnbyibdxfhtuokd after recovery_baseline.sql.
-- 기존 운영 프로젝트에서는 절대 실행하지 마세요.
-- Run BEFORE the real owner signs up. Existing owner or business data => fail.
-- Synthetic users have only IDs/emails/verification timestamps; no passwords,
-- sessions, tokens, mailed invitations, or persisted business samples are made.
-- Execute this ENTIRE file. It always ends with ROLLBACK, never COMMIT.
-- On any failed assertion the DO statement is atomic and the transaction aborts:
-- all synthetic changes are rolled back, including when the SQL client stops at
-- the error. If a client retains the failed transaction, issue ROLLBACK to close it.
-- The script author has not executed these checks; root/operator runs them.

begin;

do $$
declare
  main_store constant uuid := '00000000-0000-4000-8000-000000000001';
  other_store constant uuid := 'f0000000-0000-4000-8000-000000000100';
  owner_user constant uuid := 'f0000000-0000-4000-8000-000000000001';
  editor_user constant uuid := 'f0000000-0000-4000-8000-000000000002';
  viewer_user constant uuid := 'f0000000-0000-4000-8000-000000000003';
  request_user constant uuid := 'f0000000-0000-4000-8000-000000000004';
  other_user constant uuid := 'f0000000-0000-4000-8000-000000000005';
  request_id uuid;
  blocked boolean;
  affected bigint;
  protected_before jsonb;
  protected_after jsonb;
  metadata_before jsonb;
  version_before bigint;
  result jsonb;
begin
  if current_user in ('anon', 'authenticated', 'service_role') then
    raise exception 'VALIDATION: start with the administrative SQL role.';
  end if;
  if exists (select 1 from public.store_datasets)
    or exists (select 1 from public.store_records)
    or exists (select 1 from public.access_requests)
    or exists (select 1 from private.expense_locks)
    or exists (select 1 from public.store_members)
    or exists (select 1 from auth.users where lower(email) = 'yong201712@gmail.com') then
    raise exception 'VALIDATION: expected empty recovery DB before real owner signup; no changes made.';
  end if;
  if (select count(*) from public.stores) <> 1
    or not exists (select 1 from public.stores where id = main_store and name = 'POCO')
    or (select count(*) from public.allowed_users) <> 1
    or not exists (select 1 from public.allowed_users where email = 'yong201712@gmail.com'
      and store_id = main_store and role = 'owner') then
    raise exception 'VALIDATION: bootstrap configuration differs from reviewed recovery baseline.';
  end if;
  if exists (select 1 from auth.users where id in (owner_user, editor_user, viewer_user, request_user, other_user))
    or exists (select 1 from public.stores where id = other_store) then
    raise exception 'VALIDATION: fixture IDs already exist; refusing to touch existing identities.';
  end if;
  if (select count(*) from pg_catalog.pg_class c
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
      where c.relrowsecurity and (
        (n.nspname = 'public' and c.relname in ('stores', 'allowed_users', 'store_members',
          'store_datasets', 'store_records', 'access_requests'))
        or (n.nspname = 'private' and c.relname = 'expense_locks')
      )) <> 7 then
    raise exception 'VALIDATION: RLS must be enabled on all seven app tables.';
  end if;

  -- Bootstrap: a matching email alone must never create an owner membership.
  insert into auth.users(id, email, email_confirmed_at)
  values (owner_user, 'yong201712@gmail.com', null);
  if exists (select 1 from public.store_members where user_id = owner_user) then
    raise exception 'VALIDATION: unverified owner email received membership.';
  end if;
  perform set_config('request.jwt.claim.sub', owner_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_user, 'role', 'authenticated', 'email', 'yong201712@gmail.com')::text, true);
  execute 'set local role authenticated';
  if private.is_verified_user() or exists (select 1 from public.store_members) then
    raise exception 'VALIDATION: unverified identity gained access.';
  end if;
  execute 'reset role';
  update auth.users set email_confirmed_at = now() where id = owner_user;
  if (select count(*) from public.store_members where user_id = owner_user
      and store_id = main_store and role = 'owner') <> 1 then
    raise exception 'VALIDATION: verified owner trigger did not create exactly one membership.';
  end if;

  insert into auth.users(id, email, email_confirmed_at) values
    (editor_user, 'recovery-editor@example.invalid', now()),
    (viewer_user, 'recovery-viewer@example.invalid', now()),
    (request_user, 'recovery-requester@example.invalid', now()),
    (other_user, 'recovery-other@example.invalid', now());
  if exists (select 1 from public.store_members where user_id <> owner_user) then
    raise exception 'VALIDATION: an unapproved signup received membership.';
  end if;
  insert into public.stores(id, name) values (other_store, 'ROLLBACK verification store');
  insert into public.store_members(store_id, user_id, role) values
    (main_store, editor_user, 'editor'), (main_store, viewer_user, 'viewer'),
    (other_store, other_user, 'editor');
  insert into public.store_datasets(store_id, meta) values (other_store, '{"test":"other-store"}');
  insert into public.store_records(store_id, collection, record_key, payload)
  values (other_store, 'materials', 'other-material', '{"materialId":"other-material","name":"ROLLBACK only"}');

  -- Owner can see empty data and the not-configured expense lock without a password.
  execute 'set local role authenticated';
  if (select count(*) from public.store_members) <> 1
    or (select count(*) from public.stores where id = main_store) <> 1
    or exists (select 1 from public.store_datasets) then
    raise exception 'VALIDATION: verified owner cannot see the expected empty store.';
  end if;
  result := public.expense_lock_status();
  if result ->> 'configured' is distinct from 'false' then
    raise exception 'VALIDATION: new owner expense lock should be unconfigured.';
  end if;
  insert into public.store_datasets(store_id, meta)
  values (main_store, '{"test":"ROLLBACK only","dataClass":"검증 임시 자료"}');
  insert into public.store_records(store_id, collection, record_key, payload) values
    (main_store, 'expenses', 'expense-fixture', '{"expenseId":"expense-fixture","amount":12345}'),
    (main_store, 'monthlyExpensePlan', 'plan-fixture', '{"month":"2026-12","category":"검증","amount":6789}'),
    (main_store, 'auditLog', 'audit-expense', '{"auditId":"audit-expense","table":"expenses","beforeJson":"{\"amount\":12345}"}'),
    (main_store, 'auditLog', 'audit-plan', '{"auditId":"audit-plan","table":"monthlyExpensePlan","afterJson":"{\"amount\":6789}"}'),
    (main_store, 'auditLog', 'audit-unknown', '{"auditId":"audit-unknown","table":"unknown-scope"}'),
    (main_store, 'auditLog', 'audit-missing', '{"auditId":"audit-missing"}'),
    (main_store, 'materials', 'main-material', '{"materialId":"main-material","name":"ROLLBACK initial"}'),
    (main_store, 'auditLog', 'audit-material', '{"auditId":"audit-material","table":"materials","action":"검증"}');
  if (select count(*) from public.store_records where store_id = main_store) <> 8 then
    raise exception 'VALIDATION: owner cannot read all fixture records.';
  end if;
  select jsonb_agg(to_jsonb(r) order by r.collection, r.record_key) into protected_before
  from public.store_records r where r.store_id = main_store
    and private.is_owner_only_record(r.collection, r.payload);
  execute 'reset role';

  -- Anonymous role: actual SQL grants, not only a mocked frontend assertion.
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  execute 'set local role anon';
  blocked := false;
  begin perform 1 from public.store_records; exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: anonymous record SELECT was permitted.'; end if;
  blocked := false;
  begin perform public.expense_lock_status(); exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: anonymous expense RPC was permitted.'; end if;
  if has_function_privilege('anon', 'public.replace_store_dataset(jsonb,jsonb)', 'EXECUTE')
    or has_function_privilege('anon', 'public.clear_sample_dataset()', 'EXECUTE')
    or has_function_privilege('anon', 'public.set_expense_lock_password(text,text)', 'EXECUTE')
    or has_function_privilege('anon', 'public.verify_expense_lock_password(text)', 'EXECUTE') then
    raise exception 'VALIDATION: another public RPC is executable by anonymous callers.';
  end if;
  execute 'reset role';

  -- Editor: general records readable, cost snapshots and unknown audit scopes hidden.
  perform set_config('request.jwt.claim.sub', editor_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', editor_user, 'role', 'authenticated', 'email', 'recovery-editor@example.invalid')::text, true);
  execute 'set local role authenticated';
  if (select count(*) from public.store_records) <> 2
    or exists (select 1 from public.store_records where collection in ('expenses', 'monthlyExpensePlan'))
    or exists (select 1 from public.store_records where collection = 'auditLog' and record_key <> 'audit-material') then
    raise exception 'VALIDATION: editor cost/audit confidentiality failed.';
  end if;
  blocked := false;
  begin
    insert into public.store_records(store_id, collection, record_key, payload)
    values (main_store, 'expenses', 'forbidden-expense', '{"expenseId":"forbidden-expense"}');
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: editor expense INSERT was permitted.'; end if;
  blocked := false;
  begin
    insert into public.store_records(store_id, collection, record_key, payload)
    values (main_store, 'auditLog', 'forbidden-audit', '{"auditId":"forbidden-audit","table":"expenses"}');
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: editor expense-audit INSERT was permitted.'; end if;
  update public.store_records set payload = '{"auditId":"audit-expense","table":"materials"}'
  where store_id = main_store and collection = 'auditLog' and record_key = 'audit-expense';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'VALIDATION: editor relabeled a hidden audit row.'; end if;
  delete from public.store_records where store_id = main_store and collection = 'auditLog' and record_key = 'audit-expense';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'VALIDATION: editor deleted a hidden audit row.'; end if;
  blocked := false;
  begin
    update public.store_records set payload = '{"auditId":"audit-material","table":"expenses"}'
    where store_id = main_store and collection = 'auditLog' and record_key = 'audit-material';
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: editor changed a public audit to a protected scope.'; end if;
  blocked := false;
  begin
    perform public.expense_lock_status();
  exception when raise_exception then
    blocked := sqlerrm = '관리자만 운영 비용 잠금을 확인할 수 있습니다.';
  end;
  if not blocked then raise exception 'VALIDATION: editor expense lock status was not refused correctly.'; end if;
  blocked := false;
  begin
    insert into public.store_records(store_id, collection, record_key, payload)
    values (other_store, 'materials', 'foreign-insert', '{"materialId":"foreign-insert"}');
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: editor inserted into another store.'; end if;

  -- A staff snapshot has no cost rows. Hidden rows must survive byte-for-byte.
  perform public.replace_store_dataset('{"test":"editor-save","dataClass":"검증 임시 자료"}', '[
    {"collection":"materials","record_key":"main-material","payload":{"materialId":"main-material","name":"ROLLBACK edited"}},
    {"collection":"auditLog","record_key":"audit-material","payload":{"auditId":"audit-material","table":"materials","action":"수정"}}
  ]');
  if (select count(*) from public.store_records) <> 2
    or not exists (select 1 from public.store_records where record_key = 'main-material'
      and payload ->> 'name' = 'ROLLBACK edited') then
    raise exception 'VALIDATION: ordinary editor snapshot save failed.';
  end if;
  select meta, version into metadata_before, version_before from public.store_datasets where store_id = main_store;
  blocked := false;
  begin
    perform public.replace_store_dataset('{"test":"MUST NOT COMMIT"}', '[
      {"collection":"auditLog","record_key":"audit-expense","payload":{"auditId":"audit-expense","table":"materials"}}
    ]');
  exception when unique_violation then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: forged protected audit key did not fail atomically.'; end if;
  if not exists (select 1 from public.store_datasets where store_id = main_store
    and meta = metadata_before and version = version_before)
    or (select count(*) from public.store_records) <> 2 then
    raise exception 'VALIDATION: failed snapshot changed metadata/version/general records.';
  end if;
  execute 'reset role';
  select jsonb_agg(to_jsonb(r) order by r.collection, r.record_key) into protected_after
  from public.store_records r where r.store_id = main_store
    and private.is_owner_only_record(r.collection, r.payload);
  if protected_after is distinct from protected_before then
    raise exception 'VALIDATION: staff writes changed hidden cost/audit rows or their metadata.';
  end if;

  -- Viewer: reads the same safe scope, cannot insert/update/delete/replace.
  perform set_config('request.jwt.claim.sub', viewer_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', viewer_user, 'role', 'authenticated', 'email', 'recovery-viewer@example.invalid')::text, true);
  execute 'set local role authenticated';
  if (select count(*) from public.store_records) <> 2
    or exists (select 1 from public.store_records where collection in ('expenses', 'monthlyExpensePlan'))
    or exists (select 1 from public.store_records where collection = 'auditLog' and record_key <> 'audit-material') then
    raise exception 'VALIDATION: viewer cost/audit confidentiality failed.';
  end if;
  blocked := false;
  begin
    insert into public.store_records(store_id, collection, record_key, payload)
    values (main_store, 'materials', 'viewer-write', '{"materialId":"viewer-write"}');
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: viewer INSERT was permitted.'; end if;
  update public.store_records set payload = '{"materialId":"main-material","name":"forbidden"}'
  where store_id = main_store and collection = 'materials' and record_key = 'main-material';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'VALIDATION: viewer UPDATE was permitted.'; end if;
  delete from public.store_records where store_id = main_store and collection = 'materials' and record_key = 'main-material';
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'VALIDATION: viewer DELETE was permitted.'; end if;
  blocked := false;
  begin
    perform public.replace_store_dataset('{"test":"viewer-forbidden"}', '[]');
  exception when raise_exception then
    blocked := sqlerrm = '편집 가능한 매장을 하나로 확인할 수 없습니다.';
  end;
  if not blocked then raise exception 'VALIDATION: viewer snapshot replacement was not refused correctly.'; end if;
  execute 'reset role';

  -- Another-store member cannot read or write this store, or override RPC target.
  perform set_config('request.jwt.claim.sub', other_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', other_user, 'role', 'authenticated', 'email', 'recovery-other@example.invalid')::text, true);
  execute 'set local role authenticated';
  if exists (select 1 from public.store_records where store_id = main_store)
    or exists (select 1 from public.store_datasets where store_id = main_store)
    or (select count(*) from public.store_records where store_id = other_store) <> 1 then
    raise exception 'VALIDATION: cross-store read boundary failed.';
  end if;
  blocked := false;
  begin
    insert into public.store_records(store_id, collection, record_key, payload)
    values (main_store, 'materials', 'outsider-write', '{"materialId":"outsider-write"}');
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: another-store member wrote this store.'; end if;
  blocked := false;
  begin
    perform public.replace_store_dataset('{"test":"wrong-store"}', jsonb_build_array(jsonb_build_object(
      'store_id', main_store, 'collection', 'materials', 'record_key', 'wrong-store', 'payload', '{}'::jsonb
    )));
  exception when raise_exception then
    blocked := sqlerrm = '기록 형식 또는 매장 식별값이 올바르지 않습니다.';
  end;
  if not blocked then raise exception 'VALIDATION: snapshot accepted a conflicting store_id.'; end if;
  execute 'reset role';

  -- A verified non-member can request access but cannot self-assign membership.
  perform set_config('request.jwt.claim.sub', request_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', request_user, 'role', 'authenticated', 'email', 'recovery-requester@example.invalid')::text, true);
  execute 'set local role authenticated';
  if exists (select 1 from public.store_records) or exists (select 1 from public.store_members) then
    raise exception 'VALIDATION: non-member signup can read app records/membership.';
  end if;
  insert into public.access_requests(user_id, email)
  values (request_user, 'recovery-requester@example.invalid') returning id into request_id;
  update public.access_requests set status = 'approved', assigned_role = 'editor' where id = request_id;
  get diagnostics affected = row_count;
  if affected <> 0 then raise exception 'VALIDATION: requester approved their own access.'; end if;
  execute 'reset role';

  perform set_config('request.jwt.claim.sub', owner_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', owner_user, 'role', 'authenticated', 'email', 'yong201712@gmail.com')::text, true);
  execute 'set local role authenticated';
  blocked := false;
  begin
    update public.access_requests set user_id = viewer_user, status = 'approved' where id = request_id;
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: owner API allowed request identity mutation.'; end if;
  blocked := false;
  begin
    update public.access_requests set store_id = other_store, status = 'approved' where id = request_id;
  exception when insufficient_privilege then blocked := true; end;
  if not blocked then raise exception 'VALIDATION: owner API allowed request store mutation.'; end if;
  update public.access_requests set status = 'approved', assigned_role = 'editor' where id = request_id;
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'VALIDATION: owner could not approve the real requester.'; end if;
  execute 'reset role';
  if not exists (select 1 from public.allowed_users where email = 'recovery-requester@example.invalid'
      and store_id = main_store and role = 'editor')
    or not exists (select 1 from public.store_members where user_id = request_user
      and store_id = main_store and role = 'editor') then
    raise exception 'VALIDATION: approval did not create matching allowlist/membership.';
  end if;
  perform set_config('request.jwt.claim.sub', request_user::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', request_user, 'role', 'authenticated', 'email', 'recovery-requester@example.invalid')::text, true);
  execute 'set local role authenticated';
  if (select count(*) from public.store_members where user_id = request_user and role = 'editor') <> 1
    or (select count(*) from public.store_records) <> 2 then
    raise exception 'VALIDATION: approved requester cannot read the permitted app scope.';
  end if;
  execute 'reset role';

  -- Reconfirm all protected data and the other store stayed untouched.
  select jsonb_agg(to_jsonb(r) order by r.collection, r.record_key) into protected_after
  from public.store_records r where r.store_id = main_store
    and private.is_owner_only_record(r.collection, r.payload);
  if protected_after is distinct from protected_before
    or (select count(*) from public.store_records where store_id = main_store) <> 8
    or (select count(*) from public.store_records where store_id = other_store) <> 1
    or exists (select 1 from private.expense_locks) then
    raise exception 'VALIDATION: unintended fixture changes occurred.';
  end if;
  raise notice 'PASS: recovery baseline identity, RLS, snapshot preservation, approvals and cross-store checks. All fixtures will be rolled back.';
exception when others then
  -- Re-raising aborts the statement and transaction; no fixture can be committed.
  raise;
end;
$$;

select 'PASS: all recovery baseline assertions completed; synthetic fixtures are rolled back by the next statement.' as validation;
rollback;
