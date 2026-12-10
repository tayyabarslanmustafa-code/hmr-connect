-- Rollback-only authorization and state regression tests for document review.
-- Run as the migration owner after the personal-document-review migration.
-- Fixed fixture UUIDs/emails are synthetic and checked for collisions first.
-- Ready file metadata below is a test placeholder: no Storage objects, bytes,
-- emails, real accounts or real patient records are created or changed.
-- Inserts use explicit fixture ID lists. Executable updates target only the
-- exact fixture owner/session; no auth.users or auth.sessions DELETE is used.
-- The sole DELETE is an expected-permission-denial test scoped to one fixture
-- owner's document audit records. Its success would fail and roll back the test.
-- An assertion failure aborts the transaction. ROLLBACK before retrying.
begin;
select set_config('pharmassist.review_test_checks', '0', true);

create function pg_temp.pa_review_assert(p_ok boolean, p_label text)
returns void language plpgsql security invoker as $$
begin
  if p_ok is distinct from true then
    raise exception 'PERSONAL DOCUMENT REVIEW TEST FAILED: %', p_label;
  end if;
  perform set_config('pharmassist.review_test_checks',
    (current_setting('pharmassist.review_test_checks')::integer + 1)::text, true);
end;
$$;

create function pg_temp.pa_review_expect_error(p_sql text, p_expected text, p_label text)
returns void language plpgsql security invoker as $$
declare v_state text; v_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    if (p_expected ~ '^[0-9][0-9A-Z]{4}$' and v_state = p_expected)
      or (v_state = 'P0001' and v_message like p_expected || ':%') then
      perform pg_temp.pa_review_assert(true, p_label);
      return;
    end if;
    raise exception 'PERSONAL DOCUMENT REVIEW TEST FAILED: %; expected %, got %: %',
      p_label, p_expected, v_state, v_message;
  end;
  raise exception 'PERSONAL DOCUMENT REVIEW TEST FAILED: %; expected rejection but statement succeeded', p_label;
end;
$$;

create function pg_temp.pa_review_actor(p_user uuid, p_session uuid, p_anonymous boolean default false)
returns void language plpgsql security invoker as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'session_id', p_session,
    'role', case when p_user is null then 'anon' else 'authenticated' end,
    'email', 'forged@review.pharmassist.invalid', 'is_anonymous', p_anonymous,
    'user_metadata', jsonb_build_object('role', 'admin', 'approved', true, 'email_verified', true)
  )::text, true);
end;
$$;

do $grant$
declare v_schema text;
begin
  select nspname into v_schema from pg_catalog.pg_namespace where oid = pg_catalog.pg_my_temp_schema();
  execute format('grant usage on schema %I to anon, authenticated', v_schema);
  execute format('grant execute on function %I.pa_review_assert(boolean, text), %I.pa_review_expect_error(text, text, text), %I.pa_review_actor(uuid, uuid, boolean) to anon, authenticated',
    v_schema, v_schema, v_schema);
end;
$grant$;

select pg_temp.pa_review_assert(not exists (
  select 1 from auth.users where id::text like '8f080003-%'
), 'synthetic user IDs are unused');
select pg_temp.pa_review_assert(not exists (
  select 1 from auth.sessions where id::text like '8f080006-%'
), 'synthetic session IDs are unused');
select pg_temp.pa_review_assert(not exists (
  select 1 from public.pa_personal_hmrs where id::text like '8f080002-%'
), 'synthetic HMR IDs are unused');
select pg_temp.pa_review_assert(not exists (
  select 1 from public.pa_personal_documents where id::text like '8f080004-%'
), 'synthetic document IDs are unused');

insert into auth.users(id, email, email_confirmed_at, phone_confirmed_at, is_anonymous,
  banned_until, deleted_at, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id::uuid, email, case when confirmed then now() else null end,
  case when not confirmed then now() else null end, anonymous,
  case when banned then now() + interval '1 day' else null end,
  case when deleted then now() else null end, 'authenticated', 'authenticated', '{}'::jsonb,
  '{"display_name":"TEST review fixture","role":"admin","approved":true,"email_verified":true}'::jsonb,
  now(), now()
from (values
  ('8f080003-0000-4000-8000-000000000001', 'owner-a@review.pharmassist.invalid', true, false, false, false),
  ('8f080003-0000-4000-8000-000000000002', 'owner-b@review.pharmassist.invalid', true, false, false, false),
  ('8f080003-0000-4000-8000-000000000003', 'unconfirmed@review.pharmassist.invalid', false, false, false, false),
  ('8f080003-0000-4000-8000-000000000004', 'anonymous@review.pharmassist.invalid', true, true, false, false),
  ('8f080003-0000-4000-8000-000000000005', 'banned@review.pharmassist.invalid', true, false, true, false),
  ('8f080003-0000-4000-8000-000000000006', 'deleted@review.pharmassist.invalid', true, false, false, true),
  ('8f080003-0000-4000-8000-000000000007', 'no-account@review.pharmassist.invalid', true, false, false, false),
  ('8f080003-0000-4000-8000-000000000008', 'suspended@review.pharmassist.invalid', true, false, false, false)
) as fixture(id, email, confirmed, anonymous, banned, deleted);

insert into auth.sessions(id, user_id, created_at, updated_at, aal)
select replace(id::text, '8f080003-', '8f080006-')::uuid, id, now(), now(), 'aal1'::auth.aal_level
from auth.users where id in (
  '8f080003-0000-4000-8000-000000000001', '8f080003-0000-4000-8000-000000000002',
  '8f080003-0000-4000-8000-000000000003', '8f080003-0000-4000-8000-000000000004',
  '8f080003-0000-4000-8000-000000000005', '8f080003-0000-4000-8000-000000000006',
  '8f080003-0000-4000-8000-000000000007', '8f080003-0000-4000-8000-000000000008'
);

-- The existing signup trigger creates profiles only. Test accounts here are
-- operator fixtures, so no account-opening audit events affect review counts.
insert into public.pa_personal_accounts(user_id, status)
select id, case when id = '8f080003-0000-4000-8000-000000000008' then 'suspended' else 'active' end
from auth.users where id in (
  '8f080003-0000-4000-8000-000000000001', '8f080003-0000-4000-8000-000000000002',
  '8f080003-0000-4000-8000-000000000003', '8f080003-0000-4000-8000-000000000004',
  '8f080003-0000-4000-8000-000000000005', '8f080003-0000-4000-8000-000000000006',
  '8f080003-0000-4000-8000-000000000008'
);
-- Explicit references avoid consuming a nontransactional identity sequence.
insert into public.pa_personal_hmrs(id, owner_id, reference_number, patient_label, title)
overriding system value values
  ('8f080002-0000-4000-8000-000000000001', '8f080003-0000-4000-8000-000000000001', 908000001, 'TEST Review owner A', 'TEST Review folder A'),
  ('8f080002-0000-4000-8000-000000000002', '8f080003-0000-4000-8000-000000000002', 908000002, 'TEST Review owner B', 'TEST Review folder B');

insert into public.pa_personal_documents(id, owner_id, hmr_id, kind, file_name, mime_type,
  size_bytes, path, status, expires_at, storage_object_id, storage_version, actual_size_bytes,
  actual_mime_type, rejection_code, created_at, finalized_at, abandoned_at)
select id::uuid, owner_id::uuid, hmr_id::uuid, kind, 'TEST review fixture.pdf', 'application/pdf',
  128, owner_id || '/' || hmr_id || '/' || id || '.pdf', status, now() + interval '1 hour',
  case when status = 'ready' then replace(id, '8f080004-', '8f080005-')::uuid else null end,
  case when status = 'ready' then 'TEST-version-1' else null end,
  case when status = 'ready' then 128 else null end,
  case when status = 'ready' then 'application/pdf' else null end,
  case when status = 'rejected' then 'INVALID_UPLOAD' else null end,
  now() - interval '2 hours',
  case when status = 'ready' then now() - interval '1 hour' else null end,
  case when status = 'abandoned' then now() - interval '1 hour' else null end
from (values
  ('8f080004-0000-4000-8000-000000000001', '8f080003-0000-4000-8000-000000000001', '8f080002-0000-4000-8000-000000000001', 'consent', 'ready'),
  ('8f080004-0000-4000-8000-000000000002', '8f080003-0000-4000-8000-000000000002', '8f080002-0000-4000-8000-000000000002', 'report', 'ready'),
  ('8f080004-0000-4000-8000-000000000003', '8f080003-0000-4000-8000-000000000001', '8f080002-0000-4000-8000-000000000001', 'referral', 'reserved'),
  ('8f080004-0000-4000-8000-000000000004', '8f080003-0000-4000-8000-000000000001', '8f080002-0000-4000-8000-000000000001', 'other', 'rejected'),
  ('8f080004-0000-4000-8000-000000000005', '8f080003-0000-4000-8000-000000000001', '8f080002-0000-4000-8000-000000000001', 'report', 'abandoned'),
  ('8f080004-0000-4000-8000-000000000006', '8f080003-0000-4000-8000-000000000001', '8f080002-0000-4000-8000-000000000001', 'referral', 'ready')
) as fixture(id, owner_id, hmr_id, kind, status);

create temp table pa_review_original_documents as
select d.id, to_jsonb(d) - 'reviewed_at' - 'review_version' as immutable_fields
from public.pa_personal_documents as d where d.id::text like '8f080004-%';

-- Catalog checks catch grant/search-path regressions as well as runtime gates.
select pg_temp.pa_review_assert((select relrowsecurity from pg_catalog.pg_class
  where oid = 'public.pa_personal_documents'::regclass), 'document RLS remains enabled');
select pg_temp.pa_review_assert((select prosecdef and proconfig @> array['search_path=""']
  from pg_catalog.pg_proc where oid = 'pharmassist_private.set_personal_document_review(uuid,boolean,integer)'::regprocedure),
  'private mutation helper has a locked search path');
select pg_temp.pa_review_assert((select not prosecdef and proconfig @> array['search_path=""']
  from pg_catalog.pg_proc where oid = 'public.pharmassist_set_personal_document_review(uuid,boolean,integer)'::regprocedure),
  'public setter is an invoker with a locked search path');
select pg_temp.pa_review_assert((select not prosecdef from pg_catalog.pg_proc
  where oid = 'public.pharmassist_personal_workspace()'::regprocedure), 'workspace stays security invoker');
select pg_temp.pa_review_assert(not has_function_privilege('anon',
  'public.pharmassist_set_personal_document_review(uuid,boolean,integer)', 'EXECUTE')
  and not has_function_privilege('anon',
  'pharmassist_private.set_personal_document_review(uuid,boolean,integer)', 'EXECUTE'),
  'anonymous roles have no setter/helper execution grant');
select pg_temp.pa_review_assert(has_function_privilege('authenticated',
  'public.pharmassist_set_personal_document_review(uuid,boolean,integer)', 'EXECUTE')
  and not has_table_privilege('authenticated', 'public.pa_personal_documents', 'UPDATE'),
  'authenticated role receives RPC execution without direct document writes');
select pg_temp.pa_review_assert(not exists (
  select 1 from pg_catalog.pg_proc as p
  cross join lateral pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) as a
  where p.oid in ('public.pharmassist_set_personal_document_review(uuid,boolean,integer)'::regprocedure,
    'pharmassist_private.set_personal_document_review(uuid,boolean,integer)'::regprocedure)
    and a.grantee = 0 and a.privilege_type = 'EXECUTE'
), 'PUBLIC cannot execute the setter or helper');
select pg_temp.pa_review_assert((select bool_and(reviewed_at is null and review_version = 0)
  from public.pa_personal_documents where id::text like '8f080004-%'), 'uploaded and unfinished fixtures default to unreviewed');

set local role anon;
select pg_temp.pa_review_actor(null, null);
select pg_temp.pa_review_assert(current_user = 'anon' and auth.uid() is null, 'actual anonymous role is exercised');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 0)$q$, '42501', 'anonymous setter denied');
reset role;

set local role authenticated;
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000001');
select pg_temp.pa_review_assert(current_user = 'authenticated' and auth.uid() = '8f080003-0000-4000-8000-000000000001', 'actual authenticated owner role is exercised');
select pg_temp.pa_review_assert((select count(*) = 5 from public.pa_personal_documents), 'owner sees only own document metadata');
select pg_temp.pa_review_assert(not exists (select 1 from public.pa_personal_documents where id = '8f080004-0000-4000-8000-000000000002'), 'cross-owner direct read stays hidden');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000002', true, 0)$q$, 'NOT_FOUND', 'cross-owner public mutation denied');
select pg_temp.pa_review_expect_error($q$select pharmassist_private.set_personal_document_review('8f080004-0000-4000-8000-000000000002', true, 0)$q$, 'NOT_FOUND', 'private helper also checks ownership');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000999', true, 0)$q$, 'NOT_FOUND', 'missing document has same unavailable result');
select pg_temp.pa_review_expect_error($q$update public.pa_personal_documents set reviewed_at = now(), review_version = 1 where id = '8f080004-0000-4000-8000-000000000001' and owner_id = '8f080003-0000-4000-8000-000000000001'$q$, '42501', 'direct review-column update denied');
select pg_temp.pa_review_expect_error($q$update public.pa_personal_documents set owner_id = '8f080003-0000-4000-8000-000000000002' where id = '8f080004-0000-4000-8000-000000000001' and owner_id = '8f080003-0000-4000-8000-000000000001'$q$, '42501', 'owner reassignment denied');
select pg_temp.pa_review_expect_error($q$select * from pharmassist_private.pa_personal_audit_events where owner_id = '8f080003-0000-4000-8000-000000000001' and document_id = '8f080004-0000-4000-8000-000000000001'$q$, '42501', 'audit records remain private');
select pg_temp.pa_review_expect_error($q$insert into pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, document_id, action) values ('8f080003-0000-4000-8000-000000000001', '8f080002-0000-4000-8000-000000000001', '8f080004-0000-4000-8000-000000000001', 'SET_PERSONAL_DOCUMENT_REVIEW')$q$, '42501', 'client cannot forge audit events');
select pg_temp.pa_review_expect_error($q$update pharmassist_private.pa_personal_audit_events set details = '{}'::jsonb where owner_id = '8f080003-0000-4000-8000-000000000001' and document_id = '8f080004-0000-4000-8000-000000000001'$q$, '42501', 'client cannot edit fixture audit events');
select pg_temp.pa_review_expect_error($q$delete from pharmassist_private.pa_personal_audit_events where owner_id = '8f080003-0000-4000-8000-000000000001' and document_id = '8f080004-0000-4000-8000-000000000001'$q$, '42501', 'client cannot delete fixture audit events');

select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review(null, true, 0)$q$, 'VALIDATION', 'null document rejected');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', null, 0)$q$, 'VALIDATION', 'null review choice rejected');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, null)$q$, 'VALIDATION', 'null expected version rejected');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, -1)$q$, 'VALIDATION', 'negative expected version rejected');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000003', true, 0)$q$, 'INVALID_STATE', 'reserved upload cannot be reviewed');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000004', true, 0)$q$, 'INVALID_STATE', 'rejected upload cannot be reviewed');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000005', false, 0)$q$, 'INVALID_STATE', 'abandoned upload cannot use a no-op to bypass readiness');

-- Reading/viewing the workspace never marks an upload reviewed.
do $initial$
declare v_workspace jsonb; v_result jsonb;
begin
  v_workspace := public.pharmassist_personal_workspace();
  perform pg_temp.pa_review_assert(jsonb_array_length(v_workspace -> 'documents') = 5, 'workspace remains owner-scoped');
  perform pg_temp.pa_review_assert(not exists (
    select 1 from jsonb_array_elements(v_workspace -> 'documents') as d(value)
    where not (d.value ? 'reviewedAt' and d.value ? 'reviewVersion')
      or d.value -> 'reviewedAt' is distinct from 'null'::jsonb
      or (d.value ->> 'reviewVersion')::integer <> 0
  ), 'workspace explicitly exposes unreviewed/null and version zero');
  v_result := public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 0);
  perform pg_temp.pa_review_assert(v_result = jsonb_build_object('documentId', '8f080004-0000-4000-8000-000000000001', 'reviewedAt', null, 'reviewVersion', 0), 'initial matching-state no-op returns unchanged state');
end;
$initial$;
reset role;
select pg_temp.pa_review_assert((select count(*) = 0 from pharmassist_private.pa_personal_audit_events
  where owner_id::text like '8f080003-%'), 'reads, denied writes and initial no-op create no audit');

set local role authenticated;
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000001');
do $review$
declare v_result jsonb; v_same jsonb; v_workspace jsonb; v_document jsonb;
begin
  v_result := public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 0);
  perform pg_temp.pa_review_assert(v_result ->> 'documentId' = '8f080004-0000-4000-8000-000000000001'
    and (v_result ->> 'reviewVersion')::integer = 1 and v_result ->> 'reviewedAt' is not null, 'owner explicit review advances version and sets server time');
  perform pg_temp.pa_review_assert((select reviewed_at = (v_result ->> 'reviewedAt')::timestamptz and review_version = 1
    from public.pa_personal_documents where id = '8f080004-0000-4000-8000-000000000001'), 'review response matches persisted state');
  v_same := public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 1);
  perform pg_temp.pa_review_assert(v_same = v_result, 'matching-version reviewed no-op preserves timestamp and version');
  v_workspace := public.pharmassist_personal_workspace();
  select value into v_document from jsonb_array_elements(v_workspace -> 'documents')
    where value ->> 'id' = '8f080004-0000-4000-8000-000000000001';
  perform pg_temp.pa_review_assert(v_document -> 'reviewedAt' = v_result -> 'reviewedAt'
    and v_document -> 'reviewVersion' = '1'::jsonb and v_document ->> 'status' = 'ready', 'workspace reports review without changing uploaded status');
end;
$review$;
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 0)$q$, 'VERSION_CONFLICT', 'stale device cannot undo a newer review');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 0)$q$, 'VERSION_CONFLICT', 'uncertain retry must refresh even if desired state matches');
reset role;
select pg_temp.pa_review_assert((select count(*) = 1 from pharmassist_private.pa_personal_audit_events
  where owner_id::text like '8f080003-%'), 'one change creates exactly one audit despite no-op and stale retries');

set local role authenticated;
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000002', '8f080006-0000-4000-8000-000000000002');
select pg_temp.pa_review_assert((select count(*) = 1 and bool_and(reviewed_at is null and review_version = 0)
  from public.pa_personal_documents), 'other owner sees only their unchanged document');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 1)$q$, 'NOT_FOUND', 'other owner cannot clear a reviewed document');
select pg_temp.pa_review_assert(jsonb_array_length(public.pharmassist_personal_workspace() -> 'documents') = 1,
  'other owner workspace cannot disclose review flags');

select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000001');
do $unreview$
declare v_result jsonb; v_same jsonb;
begin
  v_result := public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 1);
  perform pg_temp.pa_review_assert(v_result -> 'reviewedAt' = 'null'::jsonb
    and (v_result ->> 'reviewVersion')::integer = 2, 'owner can clear review with the current version');
  v_same := public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 2);
  perform pg_temp.pa_review_assert(v_same = v_result, 'matching-version unreviewed no-op stays unchanged');
end;
$unreview$;
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 1)$q$, 'VERSION_CONFLICT', 'stale review cannot overwrite a later explicit unreview');
select pg_temp.pa_review_assert((public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 2) ->> 'reviewVersion')::integer = 3,
  'review can be recorded again using the latest version');
reset role;

select pg_temp.pa_review_assert((select count(*) = 3 from pharmassist_private.pa_personal_audit_events
  where owner_id::text like '8f080003-%'), 'three real state changes create exactly three events');
select pg_temp.pa_review_assert((select jsonb_agg(details -> 'reviewVersion' order by (details ->> 'reviewVersion')::integer) = '[1,2,3]'::jsonb
  and bool_and(action = 'SET_PERSONAL_DOCUMENT_REVIEW'
    and owner_id = '8f080003-0000-4000-8000-000000000001'
    and hmr_id = '8f080002-0000-4000-8000-000000000001'
    and document_id = '8f080004-0000-4000-8000-000000000001'
    and not (details ?| array['fileName', 'patientLabel', 'path', 'contents']))
  from pharmassist_private.pa_personal_audit_events where owner_id::text like '8f080003-%'),
  'audit events retain owner/document/version history without file contents or labels');
select pg_temp.pa_review_assert((select details -> 'reviewed' = 'false'::jsonb
  and details -> 'reviewedAt' = 'null'::jsonb and details ->> 'previousReviewedAt' is not null
  and details -> 'previousReviewVersion' = '1'::jsonb
  from pharmassist_private.pa_personal_audit_events where document_id = '8f080004-0000-4000-8000-000000000001'
    and details -> 'reviewVersion' = '2'::jsonb), 'clearing review is recorded honestly in audit history');

-- Authentication is checked before all state returns, including no-ops.
set local role authenticated;
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000003', '8f080006-0000-4000-8000-000000000003');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'phone confirmation and forged verified metadata do not authorize email-unconfirmed user');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000004', '8f080006-0000-4000-8000-000000000004', false);
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'actual anonymous account denied despite forged JWT claim');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000005', '8f080006-0000-4000-8000-000000000005');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'banned user denied');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000006', '8f080006-0000-4000-8000-000000000006');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'deleted user denied');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000007', '8f080006-0000-4000-8000-000000000007');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'FORBIDDEN', 'confirmed user without personal account denied');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000008', '8f080006-0000-4000-8000-000000000008');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'FORBIDDEN', 'suspended personal account denied');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', null);
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'missing live-session claim denied');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000002');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'another owner session cannot be borrowed');
-- This never-created fixture ID exercises the absent-session lookup that also
-- rejects a token after its session row is removed. It does not test deletion.
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000998');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'absent session row cannot authorize a matching-state retry');
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000001', true);
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'anonymous JWT flag denied');
reset role;

-- Change only the exact synthetic owner to prove live revocation with an old JWT.
update public.pa_personal_accounts set status = 'suspended'
  where user_id = '8f080003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000001');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 3)$q$, 'FORBIDDEN', 'new suspension blocks a state change under the old JWT');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'FORBIDDEN', 'new suspension also blocks a matching-state retry');
select pg_temp.pa_review_assert((select count(*) = 0 from public.pa_personal_documents), 'suspension revokes document/review visibility');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_personal_workspace()$q$, 'FORBIDDEN', 'suspension revokes workspace RPC');
reset role;
update public.pa_personal_accounts set status = 'active'
  where user_id = '8f080003-0000-4000-8000-000000000001';
-- Expire only the session created for fixture owner A above. This proves an
-- existing JWT loses authorization when its session becomes inactive, without
-- deleting any session. An actual session-deletion lifecycle test is separate.
update auth.sessions set not_after = now() - interval '1 minute'
  where id = '8f080006-0000-4000-8000-000000000001'
    and user_id = '8f080003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_review_actor('8f080003-0000-4000-8000-000000000001', '8f080006-0000-4000-8000-000000000001');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', false, 3)$q$, 'AUTH_REQUIRED', 'expired fixture session blocks changes despite valid-looking JWT');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_set_personal_document_review('8f080004-0000-4000-8000-000000000001', true, 3)$q$, 'AUTH_REQUIRED', 'expired fixture session blocks no-op retry');
select pg_temp.pa_review_assert((select count(*) = 0 from public.pa_personal_documents), 'expired fixture session revokes metadata visibility');
select pg_temp.pa_review_expect_error($q$select public.pharmassist_personal_workspace()$q$, 'AUTH_REQUIRED', 'expired fixture session revokes workspace RPC');
reset role;

select pg_temp.pa_review_assert((select count(*) = 3 from pharmassist_private.pa_personal_audit_events
  where owner_id::text like '8f080003-%'), 'all authorization failures leave audit history unchanged');
select pg_temp.pa_review_assert((select review_version = 3 and reviewed_at is not null
  from public.pa_personal_documents where id = '8f080004-0000-4000-8000-000000000001'), 'rejected attempts preserve the final owner decision');
select pg_temp.pa_review_assert(not exists (
  select 1 from public.pa_personal_documents as d
  join pg_temp.pa_review_original_documents as original on original.id = d.id
  where (to_jsonb(d) - 'reviewed_at' - 'review_version') is distinct from original.immutable_fields
), 'review changes preserve every byte/path/status/ownership metadata field');
select pg_temp.pa_review_assert((select bool_and(reviewed_at is null and review_version = 0)
  from public.pa_personal_documents where id::text like '8f080004-%'
    and id <> '8f080004-0000-4000-8000-000000000001'), 'unrelated documents remain unreviewed');

select 'PASS: personal document review authorization and state' as result,
  current_setting('pharmassist.review_test_checks')::integer as checks;
rollback;
