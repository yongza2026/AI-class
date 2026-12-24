-- POCO Operations Recovery: standalone baseline, NOT an incremental migration.
-- ONLY for the NEW, EMPTY project ftqhajnbyibdxfhtuokd (Seoul).
-- 기존 운영 DB / 기존 자료가 있는 프로젝트에서는 절대 실행하지 마세요.
-- Operator must verify the project reference before execution; SQL cannot infer
-- the Supabase management project reference from a normal PostgreSQL connection.
-- Existing objects cause a safe failure. No DROP, TRUNCATE, or business-data seed.
-- Platform organization label and app login identity are different concepts.
-- Sole bootstrap app owner: yong201712@gmail.com, AFTER verified email signup.
-- No credentials, password values, token values, or old project data belong here.
--
-- Apply this entire file as ONE transaction. Do not run selected fragments.
-- Pending validation: this file has not been executed by its author.
-- Existing API signatures are preserved. Whole-snapshot replacement still has
-- no expected-version parameter: concurrent stale edits can overwrite each
-- other. Row locking preserves atomic execution, not optimistic conflict checks.

begin;

-- Refuse an existing app/database footprint rather than silently merging it.
do $$
begin
  if current_user in ('anon', 'authenticated', 'service_role') then
    raise exception '새 프로젝트의 관리자 SQL 연결에서만 실행할 수 있습니다.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p')
  ) or pg_catalog.to_regnamespace('private') is not null then
    raise exception '빈 프로젝트 전용 baseline입니다. 기존 테이블/private 스키마가 있어 중단합니다.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in (
      'replace_store_dataset', 'clear_sample_dataset', 'expense_lock_status',
      'set_expense_lock_password', 'verify_expense_lock_password'
    )
  ) or exists (
    select 1 from pg_catalog.pg_trigger
    where tgrelid = 'auth.users'::regclass and tgname = 'approved_user_membership'
  ) then
    raise exception '기존 POCO 함수/트리거가 있어 중단합니다.';
  end if;
  if exists (
    select 1 from pg_catalog.pg_extension e
    join pg_catalog.pg_namespace n on n.oid = e.extnamespace
    where e.extname = 'pgcrypto' and n.nspname <> 'extensions'
  ) then
    raise exception 'pgcrypto 위치를 검토해야 합니다. 기존 확장을 임의로 이동하지 않습니다.';
  end if;
end;
$$;

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;
create schema private;
revoke all on schema private from public, anon, authenticated, service_role;
grant usage on schema private to authenticated;

create table public.stores (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
create table public.allowed_users (
  email text primary key check (email = lower(email) and btrim(email) <> ''),
  store_id uuid not null references public.stores(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now()
);
create table public.store_members (
  store_id uuid not null references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (store_id, user_id)
);
create table public.store_datasets (
  store_id uuid primary key references public.stores(id) on delete cascade,
  meta jsonb not null check (jsonb_typeof(meta) = 'object'),
  version bigint not null default 1 check (version > 0),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);
create table public.store_records (
  store_id uuid not null references public.stores(id) on delete cascade,
  collection text not null check (collection in (
    'suppliers', 'materials', 'menus', 'recipes', 'priceHistory', 'calendar',
    'sales', 'openingInventory', 'inventoryEvents', 'expenses',
    'monthlyExpensePlan', 'settings', 'purchaseLots', 'productionBatches',
    'bottleStates', 'auditLog'
  )),
  record_key text not null check (btrim(record_key) <> ''),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id),
  primary key (store_id, collection, record_key)
);
create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  -- Same UUID is an identifier inside this new project, not a link to old data.
  store_id uuid not null default '00000000-0000-4000-8000-000000000001'
    references public.stores(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  email text not null check (email = lower(email) and btrim(email) <> ''),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  assigned_role text not null default 'editor' check (assigned_role in ('editor', 'viewer')),
  requested_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references auth.users(id),
  unique (store_id, user_id),
  unique (store_id, email)
);
create table private.expense_locks (
  store_id uuid primary key references public.stores(id) on delete cascade,
  password_hash text not null,
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  locked_until timestamptz,
  updated_at timestamptz not null default now(),
  updated_by uuid not null references auth.users(id)
);

create index allowed_users_store_id_idx on public.allowed_users(store_id);
create index store_members_user_id_idx on public.store_members(user_id);
create index store_records_collection_idx on public.store_records(store_id, collection);
create index store_records_updated_by_idx on public.store_records(updated_by);
create index store_datasets_updated_by_idx on public.store_datasets(updated_by);
create index access_requests_store_status_idx on public.access_requests(store_id, status, requested_at);
create index access_requests_user_id_idx on public.access_requests(user_id);
create index access_requests_reviewed_by_idx on public.access_requests(reviewed_by);
create index expense_locks_updated_by_idx on private.expense_locks(updated_by);

-- Auth helpers check only the caller's verified Auth account. No client access
-- to auth.users or the server allowlist is granted.
create function private.is_verified_user()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
    where u.id = (select auth.uid()) and u.email_confirmed_at is not null
      and u.email is not null
  )
$$;
create function private.is_store_member(target_store uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_verified_user() and exists (
    select 1 from public.store_members
    where store_id = target_store and user_id = (select auth.uid())
  )
$$;
create function private.can_edit_store(target_store uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_verified_user() and exists (
    select 1 from public.store_members
    where store_id = target_store and user_id = (select auth.uid()) and role in ('owner', 'editor')
  )
$$;
create function private.is_store_owner(target_store uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select private.is_verified_user() and exists (
    select 1 from public.store_members
    where store_id = target_store and user_id = (select auth.uid()) and role = 'owner'
  )
$$;

-- Protect copies of expense details inside audit snapshots as well as the
-- expense collections. Unknown/missing audit scope is owner-only, fail closed.
create function private.is_owner_only_record(p_collection text, p_payload jsonb)
returns boolean language sql immutable security invoker set search_path = ''
as $$
  select case
    when p_collection in ('expenses', 'monthlyExpensePlan') then true
    when p_collection = 'auditLog' then coalesce((p_payload ->> 'table') not in (
      'suppliers', 'materials', 'menus', 'recipes', 'priceHistory', 'calendar',
      'sales', 'openingInventory', 'inventoryEvents', 'settings', 'purchaseLots',
      'productionBatches', 'bottleStates'
    ), true)
    else false
  end
$$;

alter table public.stores enable row level security;
alter table public.allowed_users enable row level security;
alter table public.store_members enable row level security;
alter table public.store_datasets enable row level security;
alter table public.store_records enable row level security;
alter table public.access_requests enable row level security;
alter table private.expense_locks enable row level security;

create policy "members read stores" on public.stores for select to authenticated
using ((select private.is_store_member(id)));
create policy "deny client access to allowlist" on public.allowed_users for all to authenticated
using (false) with check (false);
create policy "members read own membership" on public.store_members for select to authenticated
using (user_id = (select auth.uid()) and (select private.is_verified_user()));
create policy "members read dataset" on public.store_datasets for select to authenticated
using ((select private.is_store_member(store_id)));
create policy "editors insert dataset" on public.store_datasets for insert to authenticated
with check ((select private.can_edit_store(store_id)));
create policy "editors update dataset" on public.store_datasets for update to authenticated
using ((select private.can_edit_store(store_id))) with check ((select private.can_edit_store(store_id)));
create policy "owners delete dataset" on public.store_datasets for delete to authenticated
using ((select private.is_store_owner(store_id)));
create policy "members read records" on public.store_records for select to authenticated
using ((select private.is_store_member(store_id)) and (
  not private.is_owner_only_record(collection, payload) or (select private.is_store_owner(store_id))
));
create policy "editors insert records" on public.store_records for insert to authenticated
with check ((select private.can_edit_store(store_id)) and (
  not private.is_owner_only_record(collection, payload) or (select private.is_store_owner(store_id))
));
create policy "editors update records" on public.store_records for update to authenticated
using ((select private.can_edit_store(store_id)) and (
  not private.is_owner_only_record(collection, payload) or (select private.is_store_owner(store_id))
)) with check ((select private.can_edit_store(store_id)) and (
  not private.is_owner_only_record(collection, payload) or (select private.is_store_owner(store_id))
));
create policy "editors delete records" on public.store_records for delete to authenticated
using ((select private.can_edit_store(store_id)) and (
  not private.is_owner_only_record(collection, payload) or (select private.is_store_owner(store_id))
));
create policy "requesters and owners read access requests" on public.access_requests
for select to authenticated using ((select private.is_verified_user()) and (
  user_id = (select auth.uid()) or (select private.is_store_owner(store_id))
));
create policy "users request their own access" on public.access_requests
for insert to authenticated with check (
  (select private.is_verified_user()) and user_id = (select auth.uid())
  and email = lower(coalesce((select auth.jwt()) ->> 'email', ''))
  and store_id = '00000000-0000-4000-8000-000000000001'
  and status = 'pending' and assigned_role = 'editor'
  and reviewed_at is null and reviewed_by is null
  and not (select private.is_store_member(store_id))
);
create policy "owners review pending access requests" on public.access_requests
for update to authenticated using (
  status = 'pending' and (select private.is_store_owner(store_id))
) with check (
  status in ('approved', 'rejected') and (select private.is_store_owner(store_id))
);
create policy "deny direct expense lock access" on private.expense_locks
for all to authenticated using (false) with check (false);

create function private.set_record_audit()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (
    new.store_id is distinct from old.store_id or new.collection is distinct from old.collection
    or new.record_key is distinct from old.record_key
  ) then
    raise exception '기록의 매장/식별값은 변경할 수 없습니다.';
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
create trigger store_records_audit before insert or update on public.store_records
for each row execute function private.set_record_audit();

create function private.set_dataset_audit()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.store_id is distinct from old.store_id then
      raise exception '자료 묶음의 매장은 변경할 수 없습니다.';
    end if;
    new.version := old.version + 1;
  else
    new.version := 1;
  end if;
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
create trigger store_datasets_audit before insert or update on public.store_datasets
for each row execute function private.set_dataset_audit();

create function private.handle_approved_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  -- Signup alone does not confer owner access. The Auth server must have
  -- recorded email verification, and a server-managed allowlist must match.
  if new.email_confirmed_at is null or new.email is null then return new; end if;
  insert into public.store_members(store_id, user_id, role)
  select store_id, new.id, role from public.allowed_users where email = lower(new.email)
  on conflict (store_id, user_id) do update set role = excluded.role;
  return new;
end;
$$;
create trigger approved_user_membership
after insert or update of email, email_confirmed_at on auth.users
for each row execute function private.handle_approved_user();

create function private.prepare_access_request_review()
returns trigger language plpgsql security invoker set search_path = ''
as $$
begin
  if old.status <> 'pending' then raise exception '이미 처리된 가입 요청입니다.'; end if;
  if new.id is distinct from old.id or new.store_id is distinct from old.store_id
    or new.user_id is distinct from old.user_id or new.email is distinct from old.email
    or new.requested_at is distinct from old.requested_at then
    raise exception '승인 요청의 매장/신청자 식별값을 변경할 수 없습니다.';
  end if;
  if new.status not in ('approved', 'rejected') then
    raise exception '승인 또는 거절만 선택할 수 있습니다.';
  end if;
  if not private.is_store_owner(old.store_id) then
    raise exception '관리자만 가입 요청을 처리할 수 있습니다.';
  end if;
  new.reviewed_at := now();
  new.reviewed_by := auth.uid();
  return new;
end;
$$;
create function private.finalize_access_request()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not private.is_store_owner(new.store_id) then
    raise exception '관리자만 가입 요청을 처리할 수 있습니다.';
  end if;
  if new.status = 'approved' then
    if new.assigned_role not in ('editor', 'viewer') then
      raise exception '가입 요청으로 관리자 권한을 부여할 수 없습니다.';
    end if;
    if not exists (
      select 1 from auth.users where id = new.user_id
        and email_confirmed_at is not null and lower(email) = new.email
    ) then
      raise exception '신청자의 현재 인증된 이메일을 확인할 수 없습니다.';
    end if;
    if exists (
      select 1 from public.allowed_users where email = new.email
        and (store_id <> new.store_id or role = 'owner')
    ) or exists (
      select 1 from public.store_members where store_id = new.store_id
        and user_id = new.user_id and role = 'owner'
    ) then
      raise exception '다른 매장 또는 관리자 허용 기록을 덮어쓸 수 없습니다.';
    end if;
    insert into public.allowed_users(email, store_id, role)
    values (new.email, new.store_id, new.assigned_role)
    on conflict (email) do update set role = excluded.role
      where public.allowed_users.store_id = excluded.store_id
        and public.allowed_users.role <> 'owner';
    if not found then raise exception '기존 허용 기록과 충돌합니다.'; end if;
    insert into public.store_members(store_id, user_id, role)
    values (new.store_id, new.user_id, new.assigned_role)
    on conflict (store_id, user_id) do update set role = excluded.role
      where public.store_members.role <> 'owner';
    if not found then raise exception '기존 관리자 권한과 충돌합니다.'; end if;
  end if;
  return new;
end;
$$;
create trigger prepare_access_request_review before update on public.access_requests
for each row execute function private.prepare_access_request_review();
create trigger finalize_access_request after update of status on public.access_requests
for each row when (old.status is distinct from new.status)
execute function private.finalize_access_request();

create function public.replace_store_dataset(p_meta jsonb, p_records jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  target_store uuid;
  caller_role text;
begin
  if not private.is_verified_user() then raise exception '로그인이 필요합니다.'; end if;
  if p_meta is null or jsonb_typeof(p_meta) <> 'object'
    or p_records is null or jsonb_typeof(p_records) <> 'array' then
    raise exception '자료 설명과 기록 목록 형식이 올바르지 않습니다.';
  end if;
  if (select count(*) from public.store_members
      where user_id = auth.uid() and role in ('owner', 'editor')) <> 1 then
    raise exception '편집 가능한 매장을 하나로 확인할 수 없습니다.';
  end if;
  select store_id, role into target_store, caller_role from public.store_members
  where user_id = auth.uid() and role in ('owner', 'editor');
  if exists (
    select 1 from jsonb_array_elements(p_records) as entry(value)
    where jsonb_typeof(entry.value) <> 'object'
      or (entry.value ? 'store_id' and entry.value ->> 'store_id' is distinct from target_store::text)
  ) then
    raise exception '기록 형식 또는 매장 식별값이 올바르지 않습니다.';
  end if;
  insert into public.store_datasets(store_id, meta, updated_at, updated_by)
  values (target_store, p_meta, now(), auth.uid())
  on conflict (store_id) do update set meta = excluded.meta;
  -- The dataset-row lock held by the upsert serializes complete RPC executions.
  -- It cannot detect a caller supplying an older snapshot: CAS is a later change.
  delete from public.store_records where store_id = target_store
    and (caller_role = 'owner' or not private.is_owner_only_record(collection, payload));
  insert into public.store_records(store_id, collection, record_key, payload, updated_by)
  select target_store, item.collection, item.record_key, item.payload, auth.uid()
  from jsonb_to_recordset(p_records) as item(collection text, record_key text, payload jsonb)
  where caller_role = 'owner' or not private.is_owner_only_record(item.collection, item.payload);
  -- Hidden expense/audit rows survive staff replacement. A reused protected key
  -- produces a primary-key conflict and rolls back the entire RPC, never overwrite.
end;
$$;

create function public.clear_sample_dataset()
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  target_store uuid;
  sample_class text;
begin
  if not private.is_verified_user() then raise exception '로그인이 필요합니다.'; end if;
  if (select count(*) from public.store_members where user_id = auth.uid() and role = 'owner') <> 1 then
    raise exception '관리 가능한 매장을 하나로 확인할 수 없습니다.';
  end if;
  select store_id into target_store from public.store_members where user_id = auth.uid() and role = 'owner';
  select meta ->> 'dataClass' into sample_class from public.store_datasets
  where store_id = target_store for update;
  if sample_class is null or position('샘플' in sample_class) = 0 then
    raise exception '가상 샘플 자료만 이 기능으로 삭제할 수 있습니다.';
  end if;
  delete from public.store_records where store_id = target_store;
  delete from public.store_datasets where store_id = target_store;
end;
$$;

-- The definer implementations are private; public RPCs keep the old signatures.
-- A store row lock serializes setup/reset/verification, including initial setup
-- where no expense_locks row exists yet. No anonymous or non-owner caller enters.
create function private.expense_lock_status_impl()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  result jsonb;
begin
  if not private.is_verified_user() then raise exception '로그인이 필요합니다.'; end if;
  if (select count(*) from public.store_members where user_id = auth.uid() and role = 'owner') <> 1 then
    raise exception '관리자만 운영 비용 잠금을 확인할 수 있습니다.';
  end if;
  select jsonb_build_object(
    'configured', lock.store_id is not null,
    'lockedUntil', case when lock.locked_until > now() then lock.locked_until else null end
  ) into result from public.store_members member
  left join private.expense_locks lock on lock.store_id = member.store_id
  where member.user_id = auth.uid() and member.role = 'owner';
  return result;
end;
$$;

create function private.set_expense_lock_password_impl(p_password text, p_current_password text default null)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  target_store uuid;
  existing_hash text;
  active_lock_until timestamptz;
begin
  if not private.is_verified_user() then raise exception '로그인이 필요합니다.'; end if;
  if p_password is null or length(p_password) < 8 or octet_length(p_password) > 72 then
    raise exception '관리 비밀번호는 8자 이상, UTF-8 기준 72바이트 이하로 입력해 주세요.';
  end if;
  if (select count(*) from public.store_members where user_id = auth.uid() and role = 'owner') <> 1 then
    raise exception '관리자만 운영 비용 비밀번호를 설정할 수 있습니다.';
  end if;
  select store_id into target_store from public.store_members where user_id = auth.uid() and role = 'owner';
  perform 1 from public.stores where id = target_store for update;
  select password_hash, locked_until into existing_hash, active_lock_until
  from private.expense_locks where store_id = target_store;
  if active_lock_until > now() then
    raise exception '비밀번호 입력이 여러 번 틀렸습니다. 잠시 후 다시 시도해 주세요.';
  end if;
  if existing_hash is not null and (
    p_current_password is null or octet_length(p_current_password) > 72
    or extensions.crypt(p_current_password, existing_hash) is distinct from existing_hash
  ) then
    -- Raising rolls the transaction back. Do not pretend a failure counter here
    -- could persist. Failed unlock attempts are counted by verify RPC below.
    raise exception '현재 관리 비밀번호가 맞지 않습니다.';
  end if;
  insert into private.expense_locks(store_id, password_hash, failed_attempts, locked_until, updated_at, updated_by)
  values (target_store, extensions.crypt(p_password, extensions.gen_salt('bf', 12)), 0, null, now(), auth.uid())
  on conflict (store_id) do update set password_hash = excluded.password_hash,
    failed_attempts = 0, locked_until = null, updated_at = now(), updated_by = auth.uid();
end;
$$;

create function private.verify_expense_lock_password_impl(p_password text)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  target_store uuid;
  stored_hash text;
  attempts integer;
  active_lock_until timestamptz;
begin
  if not private.is_verified_user() then raise exception '로그인이 필요합니다.'; end if;
  if (select count(*) from public.store_members where user_id = auth.uid() and role = 'owner') <> 1 then
    raise exception '관리자만 운영 비용 잠금을 해제할 수 있습니다.';
  end if;
  select store_id into target_store from public.store_members where user_id = auth.uid() and role = 'owner';
  perform 1 from public.stores where id = target_store for update;
  select password_hash, failed_attempts, locked_until into stored_hash, attempts, active_lock_until
  from private.expense_locks where store_id = target_store;
  if stored_hash is null then raise exception '운영 비용 관리 비밀번호가 아직 설정되지 않았습니다.'; end if;
  if active_lock_until > now() then
    raise exception '비밀번호 입력이 여러 번 틀렸습니다. 잠시 후 다시 시도해 주세요.';
  end if;
  if p_password is not null and octet_length(p_password) <= 72
    and extensions.crypt(p_password, stored_hash) = stored_hash then
    update private.expense_locks set failed_attempts = 0, locked_until = null, updated_at = now(), updated_by = auth.uid()
    where store_id = target_store;
    return true;
  end if;
  -- A completed lockout starts a new five-attempt window.
  attempts := least((case when active_lock_until is not null then 0 else coalesce(attempts, 0) end) + 1, 5);
  update private.expense_locks set failed_attempts = attempts,
    locked_until = case when attempts >= 5 then now() + interval '5 minutes' else null end,
    updated_at = now(), updated_by = auth.uid()
  where store_id = target_store;
  return false;
end;
$$;

create function public.expense_lock_status()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.expense_lock_status_impl() $$;
create function public.set_expense_lock_password(p_password text, p_current_password text default null)
returns void language sql security invoker set search_path = ''
as $$ select private.set_expense_lock_password_impl(p_password, p_current_password) $$;
create function public.verify_expense_lock_password(p_password text)
returns boolean language sql security invoker set search_path = ''
as $$ select private.verify_expense_lock_password_impl(p_password) $$;

-- Explicit grants: no anonymous data, no direct membership/allowlist/lock edits.
revoke all on public.stores, public.allowed_users, public.store_members,
  public.store_datasets, public.store_records, public.access_requests,
  private.expense_locks from public, anon, authenticated, service_role;
grant select on public.stores, public.store_members, public.store_datasets,
  public.store_records, public.access_requests to authenticated;
grant insert, update, delete on public.store_datasets, public.store_records to authenticated;
grant insert (user_id, email) on public.access_requests to authenticated;
grant update (status, assigned_role) on public.access_requests to authenticated;

revoke all on all functions in schema private from public, anon, authenticated, service_role;
grant execute on function private.is_verified_user(), private.is_store_member(uuid),
  private.can_edit_store(uuid), private.is_store_owner(uuid),
  private.is_owner_only_record(text, jsonb), private.expense_lock_status_impl(),
  private.set_expense_lock_password_impl(text, text),
  private.verify_expense_lock_password_impl(text) to authenticated;
revoke all on function public.replace_store_dataset(jsonb, jsonb), public.clear_sample_dataset(),
  public.expense_lock_status(), public.set_expense_lock_password(text, text),
  public.verify_expense_lock_password(text) from public, anon, authenticated, service_role;
grant execute on function public.replace_store_dataset(jsonb, jsonb), public.clear_sample_dataset(),
  public.expense_lock_status(), public.set_expense_lock_password(text, text),
  public.verify_expense_lock_password(text) to authenticated;

-- Only configuration seeds. No store_datasets, store_records, sample records,
-- expense password, or Auth user is created here.
insert into public.stores(id, name) values ('00000000-0000-4000-8000-000000000001', 'POCO');
insert into public.allowed_users(email, store_id, role)
values ('yong201712@gmail.com', '00000000-0000-4000-8000-000000000001', 'owner');
-- Handles the case where the sole approved owner verified signup immediately
-- before baseline installation. Unverified signup receives no membership.
insert into public.store_members(store_id, user_id, role)
select '00000000-0000-4000-8000-000000000001'::uuid, id, 'owner'
from auth.users where lower(email) = 'yong201712@gmail.com' and email_confirmed_at is not null;

commit;

-- Post-apply checks in the authorized recovery project only:
-- 1. Exactly 6 public app tables; all 7 app tables including expense_locks have RLS.
-- 2. store_datasets/store_records/access_requests/expense_locks contain zero rows.
-- 3. allowed_users contains ONLY the approved app owner; no unverified membership.
-- 4. Verified owner: getUser -> store_members join stores -> empty dataset works.
-- 5. Unverified/anonymous/non-member cannot read or write business records or RPCs.
-- 6. Editor/viewer role tests: costs+cost audit hidden; viewer writes denied;
--    other-store IDs/request mutations rejected; staff replace preserves hidden rows.
-- 7. Expense setup/verify/status RPC signatures match frontend; null/overlong values
--    rejected or false, wrong unlocks count atomically, no hash returned to clients.
-- 8. Any synthetic write tests must be isolated and rolled back; never import old
--    or sample operational records just to make a successful login appear populated.
-- Recovery: before commit, any failure rolls back this installation. After commit,
-- do not DROP to retry; inspect definitions. Keep old project/deployment untouched.
