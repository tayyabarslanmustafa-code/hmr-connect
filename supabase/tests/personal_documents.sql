-- Pharmassist personal HMR/document authorization regression suite.
-- Run as the migration owner after the personal-documents migration.
-- All users, sessions, application rows and Storage METADATA placeholders are
-- synthetic and rollback-only. No email is sent and no object bytes are created.
-- Storage API upload/download, MIME/size enforcement and byte integrity require
-- the separate live API checks; SQL placeholders cannot establish those facts.
-- An assertion failure aborts this transaction: ROLLBACK before retrying.
begin;

create function pg_temp.pa_docs_assert(p_ok boolean, p_label text)
returns void language plpgsql security invoker as $$
begin
  if p_ok is distinct from true then
    raise exception 'PERSONAL DOCUMENT TEST FAILED: %', p_label;
  end if;
end;
$$;

create function pg_temp.pa_docs_expect_error(p_sql text, p_expected text, p_label text)
returns void language plpgsql security invoker as $$
declare v_state text; v_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    if (p_expected ~ '^[0-9][0-9A-Z]{4}$' and v_state = p_expected)
      or (v_state = 'P0001' and v_message like p_expected || ':%') then return; end if;
    raise exception 'PERSONAL DOCUMENT TEST FAILED: %; expected %, got %: %',
      p_label, p_expected, v_state, v_message;
  end;
  raise exception 'PERSONAL DOCUMENT TEST FAILED: %; expected rejection but statement succeeded', p_label;
end;
$$;

create function pg_temp.pa_docs_actor(p_user uuid, p_session uuid, p_anonymous boolean default false)
returns void language plpgsql security invoker as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'session_id', p_session,
    'role', case when p_user is null then 'anon' else 'authenticated' end,
    'email', 'forged-display-only@documents.pharmassist.invalid',
    'is_anonymous', p_anonymous,
    'user_metadata', jsonb_build_object('role', 'admin', 'approved', true, 'email_verified', true)
  )::text, true);
end;
$$;

-- RLS-filtered UPDATE/DELETE may affect zero rows instead of raising an error.
create function pg_temp.pa_docs_dml_denied(p_sql text, p_label text)
returns void language plpgsql security invoker as $$
declare v_rows bigint;
begin
  begin
    execute p_sql;
    get diagnostics v_rows = row_count;
  exception when insufficient_privilege then return;
  end;
  if v_rows <> 0 then
    raise exception 'PERSONAL DOCUMENT TEST FAILED: %; changed % rows', p_label, v_rows;
  end if;
end;
$$;

do $grant$
declare v_schema text;
begin
  select nspname into v_schema from pg_catalog.pg_namespace where oid = pg_catalog.pg_my_temp_schema();
  execute format('grant usage on schema %I to anon, authenticated', v_schema);
  execute format('grant execute on all functions in schema %I to anon, authenticated', v_schema);
end;
$grant$;

-- Fixed UUID families are checked before insertion. Never touch existing users.
select pg_temp.pa_docs_assert(not exists (
  select 1 from auth.users where id::text like '8f050003-%'
), 'synthetic user IDs are unused');
select pg_temp.pa_docs_assert(not exists (
  select 1 from auth.sessions where id::text like '8f050006-%'
), 'synthetic session IDs are unused');
select pg_temp.pa_docs_assert(not exists (
  select 1 from public.pa_workspaces where id='8f050001-0000-4000-8000-000000000001'
), 'synthetic shared workspace ID is unused');

insert into auth.users(id,email,email_confirmed_at,phone_confirmed_at,is_anonymous,
  banned_until,deleted_at,aud,role,raw_app_meta_data,raw_user_meta_data,created_at,updated_at)
select id::uuid,email,
  case when confirmed then now() else null end,
  case when phone_only then now() else null end,
  anonymous,case when banned then now()+interval '1 day' else null end,
  case when deleted then now() else null end,'authenticated','authenticated','{}'::jsonb,
  '{"role":"admin","approved":true,"email_verified":true}'::jsonb,now(),now()
from (values
  ('8f050003-0000-4000-8000-000000000001','owner-a@documents.pharmassist.invalid',true,false,false,false,false),
  ('8f050003-0000-4000-8000-000000000002','owner-b@documents.pharmassist.invalid',true,false,false,false,false),
  ('8f050003-0000-4000-8000-000000000003','shared-admin@documents.pharmassist.invalid',true,false,false,false,false),
  ('8f050003-0000-4000-8000-000000000004','unconfirmed@documents.pharmassist.invalid',false,true,false,false,false),
  ('8f050003-0000-4000-8000-000000000005','anonymous@documents.pharmassist.invalid',true,false,true,false,false),
  ('8f050003-0000-4000-8000-000000000006','banned@documents.pharmassist.invalid',true,false,false,true,false),
  ('8f050003-0000-4000-8000-000000000007','deleted@documents.pharmassist.invalid',true,false,false,false,true),
  ('8f050003-0000-4000-8000-000000000008','network-pending@documents.pharmassist.invalid',true,false,false,false,false),
  ('8f050003-0000-4000-8000-000000000009','network-suspended@documents.pharmassist.invalid',true,false,false,false,false)
) as fixture(id,email,confirmed,phone_only,anonymous,banned,deleted);

insert into auth.sessions(id,user_id,created_at,updated_at,aal)
select replace(id::text,'8f050003-','8f050006-')::uuid,id,now(),now(),'aal1'::auth.aal_level
from auth.users where id::text like '8f050003-%';

-- Shared organization data is deliberately separate from private owner data.
insert into public.pa_workspaces(id,slug,name)
values ('8f050001-0000-4000-8000-000000000001','personal-documents-authz-fixture','TEST Document isolation workspace');
insert into public.pa_clinics(id,workspace_id,name)
values ('8f050002-0000-4000-8000-000000000001','8f050001-0000-4000-8000-000000000001','TEST Document isolation clinic');
insert into public.pa_memberships(workspace_id,user_id,role,approval_status)
values
  ('8f050001-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000003','admin','approved'),
  ('8f050001-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000008','pharmacist','pending'),
  ('8f050001-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000009','pharmacist','suspended');
insert into public.pa_pharmacist_profiles(workspace_id,user_id,approval_status,availability,capacity)
values
  ('8f050001-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000008','pending','available',1),
  ('8f050001-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000009','approved','available',1);
insert into public.pa_referrals(id,workspace_id,reference_number,program,patient_name,postcode,
  referral_date,clinic_id,reason,consent,original_referral,status,created_by)
overriding system value values (
  '8f050004-0000-4000-8000-000000000001','8f050001-0000-4000-8000-000000000001',9500001,
  'HMR','TEST Shared isolation case','3023',current_date,'8f050002-0000-4000-8000-000000000001',
  'Synthetic shared record must not leak into personal HMR folders.','pending',false,'received',
  '8f050003-0000-4000-8000-000000000003');

-- The bucket configuration is part of the actual database contract.
select pg_temp.pa_docs_assert((select public is false and file_size_limit=20971520
  and allowed_mime_types @> array['application/pdf','image/png','image/jpeg',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document']
  and cardinality(allowed_mime_types)=4
  from storage.buckets where id='pharmassist-hmr-documents'),
  'document bucket is private with exact MIME allowlist and 20 MiB limit');

set local role anon;
select pg_temp.pa_docs_actor(null,null);
select pg_temp.pa_docs_assert(current_user='anon' and auth.uid() is null,'anonymous role is exercised');
select pg_temp.pa_docs_expect_error('select * from public.pa_personal_hmrs','42501','anonymous HMR table read');
select pg_temp.pa_docs_expect_error('select * from public.pa_personal_documents','42501','anonymous document table read');
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','42501','anonymous account RPC');
select pg_temp.pa_docs_expect_error('select public.pharmassist_personal_workspace()','42501','anonymous workspace RPC');
reset role;

-- An authenticated database role alone is not verified identity or a live login.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000004','8f050006-0000-4000-8000-000000000004');
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','phone confirmation and forged metadata cannot replace email confirmation');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000005','8f050006-0000-4000-8000-000000000005',false);
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','actual anonymous account denied despite forged JWT field');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000006','8f050006-0000-4000-8000-000000000006');
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','banned account denied');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000007','8f050006-0000-4000-8000-000000000007');
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','soft-deleted account denied');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001',null);
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','missing session identifier denied');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000002');
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','another user session cannot be borrowed');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001',true);
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','anonymous JWT identity denied');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select set_config('request.jwt.claims',jsonb_set(current_setting('request.jwt.claims')::jsonb,'{session_id}','"not-a-uuid"')::text,true);
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','AUTH_REQUIRED','malformed session fails closed');
reset role;
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_accounts where user_id::text like '8f050003-%'),'invalid identities create no accounts');

-- Opening a personal account is idempotent and confers no organization authority.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select pg_temp.pa_docs_assert(current_user='authenticated' and auth.uid()='8f050003-0000-4000-8000-000000000001','authenticated session fixture');
select public.pharmassist_open_personal_account();
select public.pharmassist_open_personal_account();
select pg_temp.pa_docs_assert((select count(*)=1 from public.pa_personal_accounts where user_id=auth.uid() and status='active'),'one personal account after retry');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_memberships),'personal signup grants no shared membership');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_referrals),'personal account cannot read shared referrals');
select pg_temp.pa_docs_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=0,'shared RPC remains empty for personal-only account');
select pg_temp.pa_docs_expect_error($sql$update public.pa_personal_accounts set status='active' where user_id=auth.uid()$sql$,'42501','personal account self-approval DML denied');
select pg_temp.pa_docs_expect_error($sql$insert into public.pa_personal_hmrs(owner_id,patient_label,title) values(auth.uid(),'TEST Direct insert','Forbidden direct insert')$sql$,'42501','direct HMR insert denied');
select pg_temp.pa_docs_expect_error($sql$update public.pa_personal_hmrs set owner_id='8f050003-0000-4000-8000-000000000002'$sql$,'42501','direct HMR ownership change denied');
select pg_temp.pa_docs_expect_error($sql$update public.pa_personal_documents set status='ready'$sql$,'42501','client cannot mark uploads ready');
select pg_temp.pa_docs_expect_error('delete from public.pa_personal_documents','42501','direct document metadata deletion denied');

select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Owner A","title":"TEST HMR folder A"}','8f050005-0000-4000-8000-000000000001');
select set_config('test.pa_docs.hmr_a',(select id::text from public.pa_personal_hmrs where patient_label='TEST Owner A'),true);
select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Owner A","title":"TEST HMR folder A"}','8f050005-0000-4000-8000-000000000001');
select pg_temp.pa_docs_assert((select count(*)=1 from public.pa_personal_hmrs where patient_label='TEST Owner A' and owner_id=auth.uid()),'HMR create retry returns one owner-bound folder');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Changed input","title":"Changed"}','8f050005-0000-4000-8000-000000000001')$sql$,'IDEMPOTENCY_CONFLICT','HMR request key cannot be reused for changed input');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Spoof","title":"Spoof","owner_id":"8f050003-0000-4000-8000-000000000002"}',gen_random_uuid())$sql$,'VALIDATION','HMR payload cannot choose another owner');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_create_personal_hmr('{"patientLabel":"Real Patient","title":"Invalid test label"}',gen_random_uuid())$sql$,'VALIDATION','synthetic HMR label required');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Label","title":""}',gen_random_uuid())$sql$,'VALIDATION','empty HMR title rejected');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Label","title":"Title"}',null)$sql$,'VALIDATION','HMR request identifier required');

-- Reservation validation occurs before Storage receives any bytes.
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'invalid','TEST.pdf','application/pdf',100,gen_random_uuid())$sql$,'VALIDATION','unknown document category rejected');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST.html','text/html',100,gen_random_uuid())$sql$,'VALIDATION','active HTML content type rejected');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST.pdf','application/pdf',0,gen_random_uuid())$sql$,'VALIDATION','empty upload rejected');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST.pdf','application/pdf',20971521,gen_random_uuid())$sql$,'VALIDATION','oversize reservation rejected');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST.pdf','application/pdf',100,null)$sql$,'VALIDATION','upload request identifier required');

select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST-referral-a.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000003');
select set_config('test.pa_docs.document_a',(select id::text from public.pa_personal_documents where file_name='TEST-referral-a.pdf'),true);
select set_config('test.pa_docs.path_a',(select path from public.pa_personal_documents where id=current_setting('test.pa_docs.document_a')::uuid),true);
select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST-referral-a.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000003');
select pg_temp.pa_docs_assert((select count(*)=1 from public.pa_personal_documents where file_name='TEST-referral-a.pdf' and owner_id=auth.uid() and status='reserved'),'upload reservation retry is idempotent');
select pg_temp.pa_docs_assert((select bucket_id='pharmassist-hmr-documents'
  and split_part(path,'/',1)=auth.uid()::text and position(file_name in path)=0
  from public.pa_personal_documents where id=current_setting('test.pa_docs.document_a')::uuid),
  'reserved object path uses owner namespace without original filename');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'consent','TEST-referral-a.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000003')$sql$,'IDEMPOTENCY_CONFLICT','upload receipt detects changed category');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.document_a')::uuid)$sql$,'UPLOAD_NOT_FOUND','reservation without object cannot be finalized');
select pg_temp.pa_docs_assert((select status='reserved' and finalized_at is null from public.pa_personal_documents where id=current_setting('test.pa_docs.document_a')::uuid),'missing bytes do not mark document ready');
reset role;

-- Owner B cannot find, finalize, abandon, or reserve files in owner A's HMR.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000002','8f050006-0000-4000-8000-000000000002');
select public.pharmassist_open_personal_account();
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_hmrs),'another owner cannot enumerate HMR folders');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'another owner cannot enumerate document metadata');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'consent','TEST-forged.pdf','application/pdf',100,gen_random_uuid())$sql$,'NOT_FOUND','cross-owner reservation denied');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.document_a')::uuid)$sql$,'NOT_FOUND','cross-owner finalize denied');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_abandon_personal_upload(current_setting('test.pa_docs.document_a')::uuid)$sql$,'NOT_FOUND','cross-owner abandon denied');
select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Owner B","title":"TEST HMR folder B"}','8f050005-0000-4000-8000-000000000001');
select set_config('test.pa_docs.hmr_b',(select id::text from public.pa_personal_hmrs where patient_label='TEST Owner B'),true);
select pg_temp.pa_docs_assert(current_setting('test.pa_docs.hmr_b')<>current_setting('test.pa_docs.hmr_a'),'request identifiers are owner scoped');
reset role;

-- Even a shared-workspace administrator has no access to another owner's files.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000003','8f050006-0000-4000-8000-000000000003');
select public.pharmassist_open_personal_account();
select pg_temp.pa_docs_assert((select count(*)=1 from public.pa_referrals),'shared admin fixture has real shared authority');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_hmrs),'shared admin cannot read other private HMR folders');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'shared admin cannot read other private document metadata');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.document_a')::uuid)$sql$,'NOT_FOUND','shared administrator cannot finalize another owner document');
reset role;

-- Network professional approval and personal-account suspension are independent.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000008','8f050006-0000-4000-8000-000000000008');
select public.pharmassist_open_personal_account();
select pg_temp.pa_docs_assert((select status='active' from public.pa_personal_accounts where user_id=auth.uid()),'network-pending user may open own personal account');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_referrals),'personal account does not bypass network-pending restriction');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000009','8f050006-0000-4000-8000-000000000009');
select public.pharmassist_open_personal_account();
select pg_temp.pa_docs_assert((select status='active' from public.pa_personal_accounts where user_id=auth.uid()),'network suspension does not substitute for personal-account status');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_referrals),'personal account does not bypass network suspension');
reset role;

-- Storage API operation context is exercised against the actual Storage RLS.
-- These are transaction-local metadata fixtures only, never persistent objects.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select set_config('storage.operation','storage.object.sign_upload_url',true);
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id) values('pharmassist-hmr-documents',current_setting('test.pa_docs.path_a'),auth.uid()::text)$sql$,'42501','signed upload URL cannot use ordinary upload permission');
select set_config('storage.operation','storage.object.upload',true);
select pg_temp.pa_docs_assert(storage.allow_only_operation('object.upload'),'real Storage operation helper sees test context');
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id) values('pharmassist-hmr-documents',current_setting('test.pa_docs.path_a'),'8f050003-0000-4000-8000-000000000002')$sql$,'42501','upload cannot spoof Storage owner');
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name) values('pharmassist-hmr-documents',current_setting('test.pa_docs.path_a'))$sql$,'42501','upload without Storage owner denied');
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id) values('pharmassist-hmr-documents',auth.uid()::text||'/unreserved/test.pdf',auth.uid()::text)$sql$,'42501','own prefix without exact reservation is insufficient');
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id) values('pharmassist-hmr-documents','8f050003-0000-4000-8000-000000000002/unreserved/test.pdf',auth.uid()::text)$sql$,'42501','another owner prefix denied');
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id) values('pharmassist-hmr-documents',current_setting('test.pa_docs.path_a')||'/extra.pdf',auth.uid()::text)$sql$,'42501','nested suffix cannot bypass exact path');

insert into storage.objects(id,bucket_id,name,owner_id,version,metadata)
values('8f050007-0000-4000-8000-000000000001','pharmassist-hmr-documents',
  current_setting('test.pa_docs.path_a'),auth.uid()::text,'fixture-a-v1',
  '{"size":100,"mimetype":"application/pdf"}');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'unfinalized upload cannot be downloaded');
select pg_temp.pa_docs_assert(public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.document_a')::uuid)->>'status'='ready','matching uploaded metadata finalizes');
select pg_temp.pa_docs_assert(public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.document_a')::uuid)->>'status'='ready','finalize retry succeeds without another document');
select pg_temp.pa_docs_assert((select status='ready' and storage_object_id='8f050007-0000-4000-8000-000000000001'
  and storage_version='fixture-a-v1' and actual_size_bytes=100 and actual_mime_type='application/pdf'
  and finalized_at is not null from public.pa_personal_documents where id=current_setting('test.pa_docs.document_a')::uuid),
  'ready document is pinned to exact uploaded object and version');
select pg_temp.pa_docs_assert((select count(*)=1 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'owner authenticated download reads ready object');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_abandon_personal_upload(current_setting('test.pa_docs.document_a')::uuid)$sql$,'INVALID_STATE','ready document cannot be abandoned');

-- Ordinary read access must not create transferable credentials or broad listings.
select set_config('storage.operation','storage.object.sign',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'single signed download is denied');
select set_config('storage.operation','storage.object.sign_many',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'batch signed downloads are denied');
select set_config('storage.operation','storage.object.list',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where bucket_id='pharmassist-hmr-documents'),'Storage listing cannot enumerate filenames');
select set_config('storage.operation','storage.s3.object.get',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'unapproved S3 read operation denied');
select set_config('storage.operation','',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'missing operation fails closed');
select set_config('storage.operation','storage.object.copy',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'copy source cannot be read');
select set_config('storage.operation','storage.object.move',true);
select pg_temp.pa_docs_dml_denied($sql$update storage.objects set name=name||'.moved' where id='8f050007-0000-4000-8000-000000000001'$sql$,'object move is denied');
select set_config('storage.operation','storage.object.upload_update',true);
select pg_temp.pa_docs_dml_denied($sql$update storage.objects set metadata='{"size":1,"mimetype":"application/pdf"}' where id='8f050007-0000-4000-8000-000000000001'$sql$,'object overwrite is denied');
select set_config('storage.operation','storage.object.delete_many',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'ready object is outside cleanup read scope');
select pg_temp.pa_docs_assert(pharmassist_private.can_delete_personal_object('pharmassist-hmr-documents',current_setting('test.pa_docs.path_a')) is false,'ready object cleanup predicate is false');
select pg_temp.pa_docs_dml_denied($sql$update storage.buckets set public=true where id='pharmassist-hmr-documents'$sql$,'client cannot publish document bucket');
reset role;

-- An authenticated identity or shared administrator still cannot read owner A.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000002','8f050006-0000-4000-8000-000000000002');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'cross-owner exact-path download denied');
select set_config('storage.operation','storage.object.upload',true);
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id) values('pharmassist-hmr-documents',current_setting('test.pa_docs.path_a'),auth.uid()::text)$sql$,'42501','cross-owner upload cannot overwrite known path');
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000003','8f050006-0000-4000-8000-000000000003');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'shared admin cannot download private owner object');
reset role;
set local role anon;
select pg_temp.pa_docs_actor(null,null);
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'anonymous cannot download existing object');
reset role;

-- A replaced object version cannot silently stand in for the finalized bytes.
update storage.objects set version='fixture-a-replaced' where id='8f050007-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'changed object version is not the finalized document');
reset role;
update storage.objects set version='fixture-a-v1' where id='8f050007-0000-4000-8000-000000000001';

-- Invalid metadata must commit rejection, never silently create a ready file.
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
do $mismatches$
declare v_case record; v_reservation jsonb; v_result jsonb;
begin
  for v_case in select * from (values
    ('TEST-wrong-size.pdf','{"size":99,"mimetype":"application/pdf"}'::jsonb),
    ('TEST-wrong-mime.pdf','{"size":100,"mimetype":"image/png"}'::jsonb),
    ('TEST-missing-size.pdf','{"mimetype":"application/pdf"}'::jsonb),
    ('TEST-malformed-size.pdf','{"size":"not-a-number","mimetype":"application/pdf"}'::jsonb)
  ) as fixtures(file_name,metadata) loop
    v_reservation := public.pharmassist_reserve_personal_document(
      current_setting('test.pa_docs.hmr_a')::uuid,'other',v_case.file_name,'application/pdf',100,gen_random_uuid());
    perform set_config('storage.operation','storage.object.upload',true);
    insert into storage.objects(bucket_id,name,owner_id,version,metadata)
      values('pharmassist-hmr-documents',v_reservation->>'path',auth.uid()::text,'fixture-invalid-v1',v_case.metadata);
    v_result := public.pharmassist_finalize_personal_document((v_reservation->>'documentId')::uuid);
    perform pg_temp.pa_docs_assert(v_result->>'status'='rejected' and v_result->>'rejectionCode'='INVALID_UPLOAD',v_case.file_name||' rejected');
    perform pg_temp.pa_docs_assert((select status='rejected' and storage_object_id is null and finalized_at is null
      from public.pa_personal_documents where id=(v_reservation->>'documentId')::uuid),v_case.file_name||' has no finalized identity');
    perform set_config('storage.operation','storage.object.get_authenticated',true);
    perform pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where name=v_reservation->>'path'),v_case.file_name||' cannot be downloaded');
    perform set_config('storage.operation','storage.object.delete_many',true);
    perform pg_temp.pa_docs_assert((select count(*)=1 from storage.objects where name=v_reservation->>'path'),v_case.file_name||' is visible for exact owner cleanup');
    perform pg_temp.pa_docs_assert(pharmassist_private.can_delete_personal_object('pharmassist-hmr-documents',v_reservation->>'path'),v_case.file_name||' cleanup predicate allowed');
    perform pg_temp.pa_docs_assert(public.pharmassist_finalize_personal_document((v_reservation->>'documentId')::uuid)->>'status'='rejected',v_case.file_name||' rejection retry is stable');
    perform set_config('test.pa_docs.rejected_path',v_reservation->>'path',true);
    perform set_config('test.pa_docs.rejected_id',v_reservation->>'documentId',true);
  end loop;
end;
$mismatches$;

-- SQL does not delete Storage metadata: live API tests exercise .remove().
select pg_temp.pa_docs_assert(public.pharmassist_abandon_personal_upload(current_setting('test.pa_docs.rejected_id')::uuid)->>'status'='abandoned','rejected upload can be abandoned for cleanup');
select pg_temp.pa_docs_assert(public.pharmassist_abandon_personal_upload(current_setting('test.pa_docs.rejected_id')::uuid)->>'status'='abandoned','abandon retry is stable');
select set_config('storage.operation','storage.object.delete_many',true);
select pg_temp.pa_docs_assert((select count(*)=1 from storage.objects where name=current_setting('test.pa_docs.rejected_path')),'abandoned upload remains available to owner cleanup');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where name=current_setting('test.pa_docs.rejected_path')),'abandoned upload cannot be downloaded');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.rejected_id')::uuid)$sql$,'INVALID_STATE','abandoned upload cannot later finalize');

select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'consent','TEST-abandoned-before-upload.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000004');
select set_config('test.pa_docs.abandoned_id',(select id::text from public.pa_personal_documents where file_name='TEST-abandoned-before-upload.pdf'),true);
select set_config('test.pa_docs.abandoned_path',(select path from public.pa_personal_documents where id=current_setting('test.pa_docs.abandoned_id')::uuid),true);
select public.pharmassist_abandon_personal_upload(current_setting('test.pa_docs.abandoned_id')::uuid);
select set_config('storage.operation','storage.object.upload',true);
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id,metadata) values('pharmassist-hmr-documents',current_setting('test.pa_docs.abandoned_path'),auth.uid()::text,'{"size":100,"mimetype":"application/pdf"}')$sql$,'42501','late upload cannot revive abandoned reservation');

-- Reserve both an expired empty upload and an uploaded file finalized later.
select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'consent','TEST-expired-empty.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000005');
select set_config('test.pa_docs.expired_id',(select id::text from public.pa_personal_documents where file_name='TEST-expired-empty.pdf'),true);
select set_config('test.pa_docs.expired_path',(select path from public.pa_personal_documents where id=current_setting('test.pa_docs.expired_id')::uuid),true);
select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'report','TEST-delayed-finalize.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000006');
select set_config('test.pa_docs.delayed_id',(select id::text from public.pa_personal_documents where file_name='TEST-delayed-finalize.pdf'),true);
select set_config('test.pa_docs.delayed_path',(select path from public.pa_personal_documents where id=current_setting('test.pa_docs.delayed_id')::uuid),true);
insert into storage.objects(bucket_id,name,owner_id,version,metadata)
  values('pharmassist-hmr-documents',current_setting('test.pa_docs.delayed_path'),auth.uid()::text,'fixture-delayed-v1','{"size":100,"mimetype":"application/pdf"}');
reset role;
update public.pa_personal_documents set created_at=now()-interval '2 hours',expires_at=now()-interval '1 hour'
  where id in(current_setting('test.pa_docs.expired_id')::uuid,current_setting('test.pa_docs.delayed_id')::uuid);
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select set_config('storage.operation','storage.object.upload',true);
select pg_temp.pa_docs_expect_error($sql$insert into storage.objects(bucket_id,name,owner_id,metadata) values('pharmassist-hmr-documents',current_setting('test.pa_docs.expired_path'),auth.uid()::text,'{"size":100,"mimetype":"application/pdf"}')$sql$,'42501','expired reservation rejects a new upload');
select pg_temp.pa_docs_assert(public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.delayed_id')::uuid)->>'status'='ready','already uploaded file can finalize after reservation expires');

select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000002','8f050006-0000-4000-8000-000000000002');
select set_config('storage.operation','storage.object.delete_many',true);
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where name=current_setting('test.pa_docs.rejected_path')),'another owner cannot select abandoned objects for cleanup');
select pg_temp.pa_docs_assert(pharmassist_private.can_delete_personal_object('pharmassist-hmr-documents',current_setting('test.pa_docs.rejected_path')) is false,'another owner cannot claim cleanup permission');
reset role;

-- Audit and idempotency storage is private, server-authored and retry-safe.
select pg_temp.pa_docs_assert((select count(*)=1 from pharmassist_private.pa_personal_audit_events
  where owner_id='8f050003-0000-4000-8000-000000000001' and action='OPEN_PERSONAL_ACCOUNT'),'account open audited once');
select pg_temp.pa_docs_assert((select count(*)=1 from pharmassist_private.pa_personal_audit_events
  where hmr_id=current_setting('test.pa_docs.hmr_a')::uuid and action='CREATE_PERSONAL_HMR'),'HMR create audited once');
select pg_temp.pa_docs_assert((select count(*)=1 from pharmassist_private.pa_personal_audit_events
  where document_id=current_setting('test.pa_docs.document_a')::uuid and action='RESERVE_PERSONAL_DOCUMENT'),'reservation audited once');
select pg_temp.pa_docs_assert((select count(*)=1 from pharmassist_private.pa_personal_audit_events
  where document_id=current_setting('test.pa_docs.document_a')::uuid and action='FINALIZE_PERSONAL_DOCUMENT'),'finalize retry does not duplicate audit');
select pg_temp.pa_docs_assert((select count(*)=1 from pharmassist_private.pa_personal_audit_events
  where document_id=current_setting('test.pa_docs.rejected_id')::uuid and action='REJECT_PERSONAL_DOCUMENT'),'rejection retry does not duplicate audit');
select pg_temp.pa_docs_assert((select count(*)=1 from pharmassist_private.pa_personal_audit_events
  where document_id=current_setting('test.pa_docs.rejected_id')::uuid and action='ABANDON_PERSONAL_UPLOAD'),'abandon retry does not duplicate audit');

set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select pg_temp.pa_docs_expect_error('select * from pharmassist_private.pa_personal_command_receipts','42501','private receipts cannot be read directly');
select pg_temp.pa_docs_expect_error('select * from pharmassist_private.pa_personal_audit_events','42501','private audit cannot be read directly');
select pg_temp.pa_docs_expect_error('delete from pharmassist_private.pa_personal_audit_events','42501','private audit cannot be deleted');
select pg_temp.pa_docs_expect_error($sql$update pharmassist_private.pa_personal_audit_events set details='{}'$sql$,'42501','private audit cannot be rewritten');
select pg_temp.pa_docs_expect_error('select pharmassist_private.lock_personal_account()','42501','internal lock helper has no application execute grant');
select pg_temp.pa_docs_assert(jsonb_array_length(public.pharmassist_personal_workspace()->'hmrs')=1,'personal workspace returns only own folder');
select pg_temp.pa_docs_assert((public.pharmassist_personal_workspace()->'account'->>'professionalApproval')='not_verified','personal account never represents professional approval');
reset role;

-- Composite ownership survives even privileged inserts into application tables.
select pg_temp.pa_docs_expect_error($sql$insert into public.pa_personal_documents(id,owner_id,hmr_id,kind,file_name,mime_type,size_bytes,path,expires_at)
 values('8f050008-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000002',current_setting('test.pa_docs.hmr_a')::uuid,'other','TEST-cross-owner.pdf','application/pdf',100,
 '8f050003-0000-4000-8000-000000000002/'||current_setting('test.pa_docs.hmr_a')||'/8f050008-0000-4000-8000-000000000001.pdf',now()+interval '1 hour')$sql$,
 '23503','document owner must match its HMR owner');

-- Suspension is checked before a saved response can be replayed.
update public.pa_personal_accounts set status='suspended' where user_id='8f050003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_hmrs),'personal suspension removes HMR reads immediately');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'personal suspension removes document metadata immediately');
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'personal suspension removes downloads with existing JWT');
select pg_temp.pa_docs_expect_error('select public.pharmassist_personal_workspace()','FORBIDDEN','personal suspension blocks workspace RPC');
select pg_temp.pa_docs_expect_error('select public.pharmassist_open_personal_account()','FORBIDDEN','opening again cannot undo suspension');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_create_personal_hmr('{"patientLabel":"TEST Owner A","title":"TEST HMR folder A"}','8f050005-0000-4000-8000-000000000001')$sql$,'FORBIDDEN','HMR receipt replay cannot bypass suspension');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_reserve_personal_document(current_setting('test.pa_docs.hmr_a')::uuid,'referral','TEST-referral-a.pdf','application/pdf',100,'8f050005-0000-4000-8000-000000000003')$sql$,'FORBIDDEN','upload receipt replay cannot bypass suspension');
select pg_temp.pa_docs_expect_error($sql$select public.pharmassist_finalize_personal_document(current_setting('test.pa_docs.document_a')::uuid)$sql$,'FORBIDDEN','finalize retry cannot bypass suspension');
reset role;
update public.pa_personal_accounts set status='active' where user_id='8f050003-0000-4000-8000-000000000001';

-- A previously valid session can expire or be revoked while its JWT is retained.
update auth.sessions set not_after=now()-interval '1 second' where id='8f050006-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select set_config('storage.operation','storage.object.get_authenticated',true);
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'expired session cannot read document metadata');
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'expired session cannot download');
select pg_temp.pa_docs_expect_error('select public.pharmassist_personal_workspace()','AUTH_REQUIRED','expired session denied by RPC');
reset role;
delete from auth.sessions where id='8f050006-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_hmrs),'revoked session cannot read HMRs');
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'revoked session cannot download with old JWT');
select pg_temp.pa_docs_expect_error('select public.pharmassist_personal_workspace()','AUTH_REQUIRED','revoked session denied by RPC');
reset role;
insert into auth.sessions(id,user_id,created_at,updated_at,aal)
values('8f050006-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000001',now(),now(),'aal1');

update auth.users set deleted_at=now() where id='8f050003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'deleted account cannot read saved metadata');
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'deleted account cannot download with old JWT');
select pg_temp.pa_docs_expect_error('select public.pharmassist_personal_workspace()','AUTH_REQUIRED','deleted account denied by RPC');
reset role;
update auth.users set deleted_at=null,banned_until=now()+interval '1 hour' where id='8f050003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'banned account cannot read saved metadata');
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'banned account cannot download with old JWT');
reset role;
update auth.users set banned_until=null,email_confirmed_at=null where id='8f050003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_docs_actor('8f050003-0000-4000-8000-000000000001','8f050006-0000-4000-8000-000000000001');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_personal_documents),'lost email verification cannot read saved metadata');
select pg_temp.pa_docs_assert((select count(*)=0 from storage.objects where id='8f050007-0000-4000-8000-000000000001'),'lost email verification cannot download');
reset role;
update auth.users set email_confirmed_at=now() where id='8f050003-0000-4000-8000-000000000001';

select pg_temp.pa_docs_assert((select count(*)=2 from public.pa_personal_hmrs where owner_id::text like '8f050003-%'),'only the two intended owner folders were created');
select pg_temp.pa_docs_assert((select count(*)=0 from public.pa_memberships where user_id in('8f050003-0000-4000-8000-000000000001','8f050003-0000-4000-8000-000000000002')),'personal work never granted shared membership');
select pg_temp.pa_docs_assert((select public is false from storage.buckets where id='pharmassist-hmr-documents'),'document bucket remains private');

rollback;
select 'PASS: personal ownership, live sessions, grants, metadata validation, operation-scoped Storage RLS, idempotency, audit and revocation; all synthetic rows rolled back; no file bytes tested' as personal_documents_test_result;
