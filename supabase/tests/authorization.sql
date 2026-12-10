-- Pharmassist database authorisation regression suite.
-- Run as the migration owner after the shared-workflow migration. No mail or sign-in is sent.
-- Every fixture is synthetic and every row/function created here is rolled back.
-- PostgreSQL identity sequence gaps from tested inserts are normal after rollback.
-- An assertion failure aborts the transaction: issue ROLLBACK before retrying.
begin;

create function pg_temp.pa_authz_assert(p_ok boolean, p_label text)
returns void language plpgsql security invoker as $$
begin
  if p_ok is distinct from true then
    raise exception 'AUTHZ TEST FAILED: %', p_label;
  end if;
end;
$$;

create function pg_temp.pa_authz_expect_error(p_sql text, p_expected text, p_label text)
returns void language plpgsql security invoker as $$
declare v_state text; v_message text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_message = message_text;
    if (p_expected ~ '^[0-9][0-9A-Z]{4}$' and v_state = p_expected)
      or (v_state = 'P0001' and v_message like p_expected || ':%') then return; end if;
    raise exception 'AUTHZ TEST FAILED: %; expected %, got %: %', p_label, p_expected, v_state, v_message;
  end;
  raise exception 'AUTHZ TEST FAILED: %; expected rejection but statement succeeded', p_label;
end;
$$;

create function pg_temp.pa_authz_actor(p_user uuid, p_email text default 'fixture@pharmassist.invalid', p_anonymous boolean default false)
returns void language plpgsql security invoker as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', p_user, 'role', case when p_user is null then 'anon' else 'authenticated' end,
    'email', p_email, 'is_anonymous', p_anonymous,
    'user_metadata', jsonb_build_object('role', 'admin')
  )::text, true);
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

-- Distinct fixture UUID families: workspaces=001, clinics=002, users=003, referrals=004.
select pg_temp.pa_authz_assert(not exists (
  select 1 from auth.users where id::text like '8f030003-%'
), 'fixture user UUIDs must be unused');

insert into auth.users(id, email, email_confirmed_at, is_anonymous, aud, role, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select id::uuid, email, case when confirmed then now() else null end, anonymous,
  'authenticated', 'authenticated', '{}'::jsonb, '{"role":"admin"}'::jsonb, now(), now()
from (values
  ('8f030003-0000-4000-8000-000000000001', 'admin-a@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000002', 'admin-b@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000003', 'clinic-a@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000004', 'clinic-b@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000005', 'clinic-c@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000006', 'pharmacist-a@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000007', 'pharmacist-b@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000008', 'pending@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000009', 'suspended@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-00000000000a', 'nonmember@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-00000000000b', 'owner-invite@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-00000000000c', 'wrong-invite@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-00000000000d', 'unconfirmed-invite@authz.pharmassist.invalid', false, false),
  ('8f030003-0000-4000-8000-00000000000e', 'anonymous-invite@authz.pharmassist.invalid', true, true),
  ('8f030003-0000-4000-8000-00000000000f', 'other-member@authz.pharmassist.invalid', true, false),
  ('8f030003-0000-4000-8000-000000000010', 'pending-invite@authz.pharmassist.invalid', true, false)
) as fixture(id,email,confirmed,anonymous);

select pg_temp.pa_authz_assert((select count(*)=16 from public.pa_profiles where user_id::text like '8f030003-%'),'signup creates display profiles only');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_memberships where user_id::text like '8f030003-%'),'signup metadata cannot create trusted membership');

insert into public.pa_workspaces(id,slug,name) values
 ('8f030001-0000-4000-8000-000000000001','authz-fixture-a','TEST Authorisation workspace A'),
 ('8f030001-0000-4000-8000-000000000002','authz-fixture-b','TEST Authorisation workspace B');
insert into public.pa_clinics(id,workspace_id,name) values
 ('8f030002-0000-4000-8000-000000000001','8f030001-0000-4000-8000-000000000001','TEST Clinic A'),
 ('8f030002-0000-4000-8000-000000000002','8f030001-0000-4000-8000-000000000001','TEST Clinic B'),
 ('8f030002-0000-4000-8000-000000000003','8f030001-0000-4000-8000-000000000002','TEST Clinic C');
insert into public.pa_profiles(user_id,display_name)
select id, 'TEST ' || split_part(email,'@',1) from auth.users
where id::text like '8f030003-%' and id not in (
 '8f030003-0000-4000-8000-00000000000b', '8f030003-0000-4000-8000-00000000000c',
 '8f030003-0000-4000-8000-00000000000d', '8f030003-0000-4000-8000-00000000000e'
)
on conflict (user_id) do update set display_name=excluded.display_name;
insert into public.pa_memberships(workspace_id,user_id,role,approval_status,clinic_id)
select workspace_id::uuid,user_id::uuid,role,approval_status,clinic_id::uuid
from (values
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000001','admin','approved',null),
 ('8f030001-0000-4000-8000-000000000002','8f030003-0000-4000-8000-000000000002','admin','approved',null),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000003','clinic','approved','8f030002-0000-4000-8000-000000000001'),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000004','clinic','approved','8f030002-0000-4000-8000-000000000002'),
 ('8f030001-0000-4000-8000-000000000002','8f030003-0000-4000-8000-000000000005','clinic','approved','8f030002-0000-4000-8000-000000000003'),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000006','pharmacist','approved',null),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000007','pharmacist','approved',null),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000008','pharmacist','pending',null),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000009','pharmacist','suspended',null),
 ('8f030001-0000-4000-8000-000000000002','8f030003-0000-4000-8000-00000000000f','clinic','approved','8f030002-0000-4000-8000-000000000003'),
 ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-000000000010','pharmacist','pending',null)
) as fixture(workspace_id,user_id,role,approval_status,clinic_id);
insert into public.pa_pharmacist_profiles(workspace_id,user_id,approval_status,availability,capacity,postcodes)
select workspace_id,user_id,case when approval_status='pending' then 'pending' else 'approved' end,
 'available',5,array['3023'] from public.pa_memberships
where workspace_id='8f030001-0000-4000-8000-000000000001' and role='pharmacist';

insert into public.pa_referrals(id,workspace_id,reference_number,program,patient_name,postcode,referral_date,clinic_id,reason,consent,original_referral,status,assigned_to,created_by)
overriding system value
select id::uuid,workspace_id::uuid,reference_number,'HMR',patient_name,'3023',current_date,
 clinic_id::uuid,'Fictional authorisation test referral.',consent,original_referral,status,assigned_to::uuid,created_by::uuid
from (values
 ('8f030004-0000-4000-8000-000000000001','8f030001-0000-4000-8000-000000000001',9000001,'TEST Main workflow','8f030002-0000-4000-8000-000000000001','documented',true,'ready_to_assign',null,'8f030003-0000-4000-8000-000000000003'),
 ('8f030004-0000-4000-8000-000000000002','8f030001-0000-4000-8000-000000000001',9000002,'TEST Other clinic','8f030002-0000-4000-8000-000000000002','documented',true,'received',null,'8f030003-0000-4000-8000-000000000004'),
 ('8f030004-0000-4000-8000-000000000003','8f030001-0000-4000-8000-000000000002',9000003,'TEST Other tenant','8f030002-0000-4000-8000-000000000003','documented',true,'received',null,'8f030003-0000-4000-8000-000000000005'),
 ('8f030004-0000-4000-8000-000000000004','8f030001-0000-4000-8000-000000000001',9000004,'TEST Missing evidence','8f030002-0000-4000-8000-000000000001','pending',false,'needs_information',null,'8f030003-0000-4000-8000-000000000003'),
 ('8f030004-0000-4000-8000-000000000005','8f030001-0000-4000-8000-000000000001',9000005,'TEST Assigned pharmacist A','8f030002-0000-4000-8000-000000000001','documented',true,'allocated','8f030003-0000-4000-8000-000000000006','8f030003-0000-4000-8000-000000000003'),
 ('8f030004-0000-4000-8000-000000000006','8f030001-0000-4000-8000-000000000001',9000006,'TEST Suspended assignee','8f030002-0000-4000-8000-000000000001','documented',true,'allocated','8f030003-0000-4000-8000-000000000009','8f030003-0000-4000-8000-000000000003'),
 ('8f030004-0000-4000-8000-000000000007','8f030001-0000-4000-8000-000000000001',9000007,'TEST Assigned pharmacist B','8f030002-0000-4000-8000-000000000001','documented',true,'allocated','8f030003-0000-4000-8000-000000000007','8f030003-0000-4000-8000-000000000003'),
 ('8f030004-0000-4000-8000-000000000008','8f030001-0000-4000-8000-000000000001',9000008,'TEST Approval checks','8f030002-0000-4000-8000-000000000001','documented',true,'ready_to_assign',null,'8f030003-0000-4000-8000-000000000003')
) as fixture(id,workspace_id,reference_number,patient_name,clinic_id,consent,original_referral,status,assigned_to,created_by);
insert into public.pa_assignments(workspace_id,referral_id,pharmacist_id,assigned_by)
select workspace_id,id,assigned_to,'8f030003-0000-4000-8000-000000000001' from public.pa_referrals
where workspace_id='8f030001-0000-4000-8000-000000000001' and assigned_to is not null;
insert into public.pa_notes(workspace_id,referral_id,author_id,body)
select workspace_id,id,created_by,'Fictional fixture note.' from public.pa_referrals
where id in ('8f030004-0000-4000-8000-000000000001','8f030004-0000-4000-8000-000000000002','8f030004-0000-4000-8000-000000000003');
insert into public.pa_audit_events(workspace_id,referral_id,actor_id,action,after_summary)
select workspace_id,id,created_by,'CREATE_REFERRAL',jsonb_build_object('status',status,'version',version) from public.pa_referrals
where id in ('8f030004-0000-4000-8000-000000000001','8f030004-0000-4000-8000-000000000002','8f030004-0000-4000-8000-000000000003');

insert into pharmassist_private.pa_access_invitations(workspace_id,email,role) values
 ('8f030001-0000-4000-8000-000000000001','owner-invite@authz.pharmassist.invalid','admin'),
 ('8f030001-0000-4000-8000-000000000001','unconfirmed-invite@authz.pharmassist.invalid','admin'),
 ('8f030001-0000-4000-8000-000000000001','anonymous-invite@authz.pharmassist.invalid','admin'),
 ('8f030001-0000-4000-8000-000000000001','other-member@authz.pharmassist.invalid','admin'),
 ('8f030001-0000-4000-8000-000000000001','pending-invite@authz.pharmassist.invalid','pharmacist');

-- Anonymous access: no direct data or RPC execution.
set local role anon;
select pg_temp.pa_authz_actor(null);
select pg_temp.pa_authz_assert(current_user='anon' and auth.uid() is null,'anon test identity');
select pg_temp.pa_authz_expect_error('select * from public.pa_referrals','42501','anonymous direct reads');
select pg_temp.pa_authz_expect_error('select public.pharmassist_workspace()','42501','anonymous workspace RPC');
select pg_temp.pa_authz_expect_error('select public.pharmassist_accept_invitation()','42501','anonymous invitation RPC');
reset role;

-- A signed-in non-member has no clinical records, despite forged user metadata.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000a');
select pg_temp.pa_authz_assert(current_user='authenticated' and auth.uid()='8f030003-0000-4000-8000-00000000000a','authenticated JWT fixture');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals),'nonmember referral scope');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_notes),'nonmember note scope');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_audit_events),'nonmember audit scope');
select pg_temp.pa_authz_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=0,'nonmember RPC scope');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ADD_NOTE','8f030004-0000-4000-8000-000000000001',1,'{"text":"Forged administrator"}',gen_random_uuid())$sql$,'FORBIDDEN','nonmember mutation');
select pg_temp.pa_authz_expect_error('select * from pharmassist_private.pa_access_invitations','42501','invitation table private');
reset role;

-- Clinic A may read only its own clinic, including related notes and audit.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000003');
select pg_temp.pa_authz_assert((select count(*)=6 from public.pa_referrals),'clinic own referral count');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals where clinic_id<>'8f030002-0000-4000-8000-000000000001'),'clinic boundary');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_notes),'clinic note boundary');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_audit_events),'clinic audit boundary');
select pg_temp.pa_authz_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=6,'clinic RPC uses same scope');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ADD_NOTE','8f030004-0000-4000-8000-000000000002',1,'{"text":"Wrong clinic"}',gen_random_uuid())$sql$,'FORBIDDEN','cross-clinic mutation');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000006"}',gen_random_uuid())$sql$,'FORBIDDEN','clinic cannot allocate');
select pg_temp.pa_authz_expect_error($sql$update public.pa_referrals set status='cancelled' where id='8f030004-0000-4000-8000-000000000001'$sql$,'42501','direct workflow update denied');
select pg_temp.pa_authz_expect_error($sql$update public.pa_memberships set role='admin',clinic_id=null where user_id=auth.uid()$sql$,'42501','self-promotion denied');
select pg_temp.pa_authz_expect_error($sql$update public.pa_audit_events set action='CANCEL'$sql$,'42501','audit update denied');
select pg_temp.pa_authz_expect_error($sql$delete from public.pa_audit_events$sql$,'42501','audit delete denied');
select pg_temp.pa_authz_expect_error($sql$insert into public.pa_audit_events(workspace_id,referral_id,actor_id,action,after_summary) values ('8f030001-0000-4000-8000-000000000001','8f030004-0000-4000-8000-000000000001',auth.uid(),'CANCEL','{}')$sql$,'42501','audit forgery denied');
select public.pharmassist_command('CREATE_REFERRAL',null,null,
 '{"program":"HMR","patientName":"TEST RPC creation","postcode":"3023","referralDate":"2026-12-10","clinicId":"8f030002-0000-4000-8000-000000000001","reason":"Fictional creation through authenticated RPC.","consent":"pending","originalReferral":false,"facilityName":""}',
 '8f030005-0000-4000-8000-000000000001');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_referrals where patient_name='TEST RPC creation' and created_by=auth.uid() and clinic_id='8f030002-0000-4000-8000-000000000001'),'RPC derives actor and clinic');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('CREATE_REFERRAL',null,null,'{"program":"HMR","patientName":"Real Person","postcode":"3023","referralDate":"2026-12-10","reason":"Fictional creation test.","consent":"pending","originalReferral":false}',gen_random_uuid())$sql$,'VALIDATION_ERROR','non-TEST patient rejected');
reset role;

-- Tenant administrator sees only that tenant; readiness failures are atomic.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000001');
select pg_temp.pa_authz_assert((select count(*)=8 from public.pa_referrals),'admin tenant referral count');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals where workspace_id='8f030001-0000-4000-8000-000000000002'),'admin tenant boundary');
select pg_temp.pa_authz_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=8,'admin RPC tenant boundary');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ADD_NOTE','8f030004-0000-4000-8000-000000000003',1,'{"text":"Wrong tenant"}',gen_random_uuid())$sql$,'FORBIDDEN','cross-tenant mutation');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('MARK_READY','8f030004-0000-4000-8000-000000000004',1,'{"consent":"documented","originalReferral":false}',gen_random_uuid())$sql$,'VALIDATION_ERROR','missing original evidence');
select pg_temp.pa_authz_assert((select version=1 and consent='pending' and original_referral=false and status='needs_information' from public.pa_referrals where id='8f030004-0000-4000-8000-000000000004'),'failed readiness leaves referral unchanged');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_audit_events where referral_id='8f030004-0000-4000-8000-000000000004'),'failed command creates no audit');
select public.pharmassist_command('MARK_READY','8f030004-0000-4000-8000-000000000004',1,'{"consent":"documented","originalReferral":true}',gen_random_uuid());
select pg_temp.pa_authz_assert((select status='ready_to_assign' and version=2 from public.pa_referrals where id='8f030004-0000-4000-8000-000000000004'),'validated evidence enables readiness');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000008',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000008"}',gen_random_uuid())$sql$,'VALIDATION_ERROR','pending pharmacist allocation denied');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000008',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000009"}',gen_random_uuid())$sql$,'VALIDATION_ERROR','suspended membership allocation denied');

-- Exact retry succeeds once; altered payload with the same key is rejected.
select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000006"}','8f030005-0000-4000-8000-000000000002');
select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000006"}','8f030005-0000-4000-8000-000000000002');
select pg_temp.pa_authz_assert((select version=2 and assigned_to='8f030003-0000-4000-8000-000000000006' from public.pa_referrals where id='8f030004-0000-4000-8000-000000000001'),'idempotent replay does not repeat update');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_assignments where referral_id='8f030004-0000-4000-8000-000000000001'),'one active assignment');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_audit_events where referral_id='8f030004-0000-4000-8000-000000000001' and action='ASSIGN'),'idempotent replay has one audit');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000007"}','8f030005-0000-4000-8000-000000000002')$sql$,'IDEMPOTENCY_KEY_REUSED','changed request under same key');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ADD_NOTE','8f030004-0000-4000-8000-000000000001',1,'{"text":"Stale edit"}',gen_random_uuid())$sql$,'VERSION_CONFLICT','stale referral version');
reset role;

-- A different actor cannot obtain a successful receipt by reusing its UUID.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000003');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000006"}','8f030005-0000-4000-8000-000000000002')$sql$,'FORBIDDEN','receipt bound to requesting actor');
reset role;

-- Pending and suspended users have no case data even when a referral points at them.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000008');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals),'pending pharmacist case denial');
select pg_temp.pa_authz_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=0,'pending pharmacist RPC denial');
select pg_temp.pa_authz_expect_error($sql$update public.pa_pharmacist_profiles set approval_status='approved' where user_id=auth.uid()$sql$,'42501','self-approval denied');
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000009');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals),'suspended membership case denial');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ACCEPT','8f030004-0000-4000-8000-000000000006',1,'{}',gen_random_uuid())$sql$,'FORBIDDEN','suspended assignee response denied');
reset role;

-- Assigned user only; decline removes current access but retains assignment history.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000006');
select pg_temp.pa_authz_assert((select count(*)=2 from public.pa_referrals),'approved pharmacist only own two cases');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ACCEPT','8f030004-0000-4000-8000-000000000007',1,'{}',gen_random_uuid())$sql$,'FORBIDDEN','unassigned pharmacist response denied');
select public.pharmassist_command('DECLINE','8f030004-0000-4000-8000-000000000001',2,'{"reason":"Unavailable in this fictional scenario."}',gen_random_uuid());
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals where id='8f030004-0000-4000-8000-000000000001'),'decline removes referral access');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_notes where referral_id='8f030004-0000-4000-8000-000000000001'),'decline removes note access');
reset role;

set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000001');
select pg_temp.pa_authz_assert((select status='ready_to_assign' and assigned_to is null and version=3 from public.pa_referrals where id='8f030004-0000-4000-8000-000000000001'),'decline returns to allocation');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_assignments where referral_id='8f030004-0000-4000-8000-000000000001' and declined_at is not null and cancelled_at is null),'decline history retained');
select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',3,'{"pharmacistId":"8f030003-0000-4000-8000-000000000007"}',gen_random_uuid());
reset role;
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000007');
select public.pharmassist_command('ACCEPT','8f030004-0000-4000-8000-000000000001',4,'{}',gen_random_uuid());
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ACCEPT','8f030004-0000-4000-8000-000000000001',5,'{}',gen_random_uuid())$sql$,'INVALID_TRANSITION','second distinct acceptance denied');
select public.pharmassist_command('START_REVIEW','8f030004-0000-4000-8000-000000000001',5,'{}',gen_random_uuid());
select pg_temp.pa_authz_assert((select status='in_progress' and version=6 and review_started_at is not null from public.pa_referrals where id='8f030004-0000-4000-8000-000000000001'),'accepted pharmacist can start review');
reset role;

-- Approval is checked live, independent of an existing JWT or role selector.
update public.pa_pharmacist_profiles set approval_status='suspended' where user_id='8f030003-0000-4000-8000-000000000007';
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000007');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_referrals),'profile suspension instantly removes access');
select pg_temp.pa_authz_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=0,'profile suspension reflected in RPC');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ADD_NOTE','8f030004-0000-4000-8000-000000000001',6,'{"text":"After suspension"}',gen_random_uuid())$sql$,'FORBIDDEN','profile suspension blocks mutation');
reset role;
update public.pa_memberships set approval_status='suspended' where user_id='8f030003-0000-4000-8000-000000000001';
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000001');
select pg_temp.pa_authz_expect_error($sql$select public.pharmassist_command('ASSIGN','8f030004-0000-4000-8000-000000000001',1,'{"pharmacistId":"8f030003-0000-4000-8000-000000000006"}','8f030005-0000-4000-8000-000000000002')$sql$,'FORBIDDEN','receipt replay cannot bypass live suspension');
reset role;
update public.pa_memberships set approval_status='approved' where user_id='8f030003-0000-4000-8000-000000000001';

-- Database constraints reject cross-tenant relationships even for privileged inserts.
select pg_temp.pa_authz_expect_error($sql$insert into public.pa_notes(workspace_id,referral_id,author_id,body) values ('8f030001-0000-4000-8000-000000000001','8f030004-0000-4000-8000-000000000003','8f030003-0000-4000-8000-000000000001','Cross-tenant fixture')$sql$,'23503','referral composite tenant FK');
select pg_temp.pa_authz_expect_error($sql$insert into public.pa_memberships(workspace_id,user_id,role,approval_status,clinic_id) values ('8f030001-0000-4000-8000-000000000001','8f030003-0000-4000-8000-00000000000a','clinic','approved','8f030002-0000-4000-8000-000000000003')$sql$,'23503','clinic composite tenant FK');

-- Invitation identity comes from auth.users, not editable/JWT metadata.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000c','owner-invite@authz.pharmassist.invalid');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=false,'wrong stored email cannot claim owner invitation');
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000d','unconfirmed-invite@authz.pharmassist.invalid');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=false,'unconfirmed stored email cannot claim');
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000e','anonymous-invite@authz.pharmassist.invalid',false);
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=false,'actual anonymous account cannot claim despite JWT field');
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000f','other-member@authz.pharmassist.invalid');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=false,'existing other-workspace membership not replaced');
reset role;
select pg_temp.pa_authz_assert((select workspace_id='8f030001-0000-4000-8000-000000000002' and role='clinic' and clinic_id='8f030002-0000-4000-8000-000000000003' from public.pa_memberships where user_id='8f030003-0000-4000-8000-00000000000f'),'original tenant membership preserved');
select pg_temp.pa_authz_assert((select count(*)=0 from public.pa_memberships where user_id in ('8f030003-0000-4000-8000-00000000000c','8f030003-0000-4000-8000-00000000000d','8f030003-0000-4000-8000-00000000000e')),'invalid invitation attempts grant no membership');

-- A matching verified invitation creates the intended membership exactly once.
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000b','owner-invite@authz.pharmassist.invalid');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=true,'verified owner invitation redeemed');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=false,'owner invitation single-use');
reset role;
select pg_temp.pa_authz_assert((select role='admin' and approval_status='approved' and workspace_id='8f030001-0000-4000-8000-000000000001' from public.pa_memberships where user_id='8f030003-0000-4000-8000-00000000000b'),'invitation grants exact intended role');
select pg_temp.pa_authz_assert((select count(*)=1 from public.pa_audit_events where actor_id='8f030003-0000-4000-8000-00000000000b' and action='ACCEPT_INVITATION'),'invitation redemption audit once');
update public.pa_memberships set approval_status='suspended' where user_id='8f030003-0000-4000-8000-00000000000b';
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-00000000000b','owner-invite@authz.pharmassist.invalid');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=false,'invitation replay cannot reactivate suspension');
reset role;
select pg_temp.pa_authz_assert((select approval_status='suspended' from public.pa_memberships where user_id='8f030003-0000-4000-8000-00000000000b'),'suspended membership preserved');
set local role authenticated;
select pg_temp.pa_authz_actor('8f030003-0000-4000-8000-000000000010','pending-invite@authz.pharmassist.invalid');
select pg_temp.pa_authz_assert(public.pharmassist_accept_invitation()=true,'fresh explicit invitation may approve matching pending member');
select pg_temp.pa_authz_assert(jsonb_array_length(public.pharmassist_workspace()->'cases')=0,'role invitation does not grant unapproved pharmacist clinical access');
reset role;
select pg_temp.pa_authz_assert((select approval_status='approved' and role='pharmacist' from public.pa_memberships where user_id='8f030003-0000-4000-8000-000000000010'),'matching pending membership approved');
select pg_temp.pa_authz_assert((select approval_status='pending' from public.pa_pharmacist_profiles where user_id='8f030003-0000-4000-8000-000000000010'),'invitation preserves separate professional approval');

rollback;
select 'PASS: grants, RLS, tenant/clinic scope, workflow, idempotency, audit and invitation checks; synthetic rows rolled back' as authorization_test_result;
