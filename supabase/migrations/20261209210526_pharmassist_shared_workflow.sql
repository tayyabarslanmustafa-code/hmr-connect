-- Pharmassist v0.4: shared SYNTHETIC development workspace.
-- Run as the migration owner. Never place a service-role key in the browser.
-- The public RPCs are invokers. Privileged command/auth helpers are isolated in
-- pharmassist_private, which MUST NOT be added to PostgREST's exposed schemas.
-- v0.4 deliberately allows one membership per auth user. Removing that unique
-- constraint requires an explicit selected-workspace contract in every RPC.
-- No clinical eligibility, PPA cap, fee, report-delivery or claim logic is implied.

begin;

create schema if not exists pharmassist_private;
revoke all on schema pharmassist_private from public, anon, authenticated;

create table public.pa_workspaces (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,79}$'),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  data_mode text not null default 'synthetic' check (data_mode = 'synthetic'),
  created_at timestamptz not null default pg_catalog.now()
);

create table public.pa_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null check (char_length(btrim(display_name)) between 1 and 120),
  created_at timestamptz not null default pg_catalog.now()
);

create table public.pa_clinics (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null references public.pa_workspaces(id),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  created_at timestamptz not null default pg_catalog.now(),
  unique (workspace_id, id)
);

create table public.pa_memberships (
  workspace_id uuid not null references public.pa_workspaces(id),
  user_id uuid not null references public.pa_profiles(user_id),
  role text not null check (role in ('admin', 'clinic', 'pharmacist')),
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'suspended')),
  clinic_id uuid,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  primary key (workspace_id, user_id),
  unique (user_id),
  foreign key (workspace_id, clinic_id) references public.pa_clinics(workspace_id, id),
  check ((role = 'clinic' and clinic_id is not null) or (role <> 'clinic' and clinic_id is null))
);

create table public.pa_pharmacist_profiles (
  workspace_id uuid not null,
  user_id uuid not null,
  approval_status text not null default 'pending' check (approval_status in ('pending', 'approved', 'suspended')),
  availability text not null default 'unavailable' check (availability in ('available', 'limited', 'unavailable')),
  capacity integer not null default 0 check (capacity between 0 and 10000),
  postcodes text[] not null default '{}'::text[],
  created_at timestamptz not null default pg_catalog.now(),
  primary key (workspace_id, user_id),
  foreign key (workspace_id, user_id) references public.pa_memberships(workspace_id, user_id),
  check (cardinality(postcodes) <= 1000 and array_position(postcodes, null) is null),
  check (array_to_string(postcodes, ',') ~ '^([0-9]{4}(,[0-9]{4})*)?$')
);

create table public.pa_referrals (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null references public.pa_workspaces(id),
  reference_number bigint generated always as identity (start with 1001) unique,
  program text not null check (program in ('HMR', 'RMMR')),
  patient_name text not null check (char_length(btrim(patient_name)) between 6 and 120 and patient_name ~* '^TEST[[:space:]_:-]'),
  postcode text not null check (postcode ~ '^[0-9]{4}$'),
  referral_date date not null,
  clinic_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 2000),
  consent text not null check (consent in ('pending', 'documented')),
  original_referral boolean not null default false,
  facility_name text not null default '',
  status text not null default 'received' check (status in ('received', 'needs_information', 'ready_to_assign', 'allocated', 'accepted', 'in_progress', 'cancelled')),
  assigned_to uuid,
  version integer not null default 1 check (version > 0),
  created_by uuid not null,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  information_request text,
  cancellation_reason text,
  cancelled_at timestamptz,
  review_started_at timestamptz,
  unique (workspace_id, id),
  foreign key (workspace_id, clinic_id) references public.pa_clinics(workspace_id, id),
  foreign key (workspace_id, assigned_to) references public.pa_pharmacist_profiles(workspace_id, user_id),
  foreign key (workspace_id, created_by) references public.pa_memberships(workspace_id, user_id),
  check ((program = 'RMMR' and char_length(btrim(facility_name)) between 2 and 120) or (program = 'HMR' and facility_name = '')),
  check ((status in ('allocated', 'accepted', 'in_progress') and assigned_to is not null) or (status in ('received', 'needs_information', 'ready_to_assign') and assigned_to is null) or status = 'cancelled'),
  check (information_request is null or char_length(btrim(information_request)) between 3 and 2000),
  check (cancellation_reason is null or char_length(btrim(cancellation_reason)) between 3 and 2000)
);

create table public.pa_assignments (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null,
  referral_id uuid not null,
  pharmacist_id uuid not null,
  assigned_by uuid not null,
  assigned_at timestamptz not null default pg_catalog.now(),
  accepted_at timestamptz,
  declined_at timestamptz,
  decline_reason text,
  cancelled_at timestamptz,
  foreign key (workspace_id, referral_id) references public.pa_referrals(workspace_id, id),
  foreign key (workspace_id, pharmacist_id) references public.pa_pharmacist_profiles(workspace_id, user_id),
  foreign key (workspace_id, assigned_by) references public.pa_memberships(workspace_id, user_id),
  check ((declined_at is null and decline_reason is null) or (declined_at is not null and char_length(btrim(decline_reason)) between 3 and 2000)),
  check (not (declined_at is not null and cancelled_at is not null)),
  check (not (declined_at is not null and accepted_at is not null))
);
create unique index pa_assignments_one_active_idx on public.pa_assignments(workspace_id, referral_id) where declined_at is null and cancelled_at is null;

create table public.pa_notes (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null,
  referral_id uuid not null,
  author_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  kind text not null default 'note' check (kind in ('note', 'information_request', 'decline', 'cancellation')),
  created_at timestamptz not null default pg_catalog.now(),
  foreign key (workspace_id, referral_id) references public.pa_referrals(workspace_id, id),
  foreign key (workspace_id, author_id) references public.pa_memberships(workspace_id, user_id)
);

create table public.pa_audit_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null,
  referral_id uuid,
  actor_id uuid not null,
  action text not null check (action in ('CREATE_REFERRAL', 'REQUEST_INFORMATION', 'MARK_READY', 'ASSIGN', 'ACCEPT', 'DECLINE', 'START_REVIEW', 'CANCEL', 'ADD_NOTE', 'ACCEPT_INVITATION')),
  happened_at timestamptz not null default pg_catalog.now(),
  before_summary jsonb,
  after_summary jsonb not null,
  details jsonb not null default '{}'::jsonb,
  foreign key (workspace_id, referral_id) references public.pa_referrals(workspace_id, id),
  foreign key (workspace_id, actor_id) references public.pa_memberships(workspace_id, user_id),
  check (before_summary is null or jsonb_typeof(before_summary) = 'object'),
  check (jsonb_typeof(after_summary) = 'object' and jsonb_typeof(details) = 'object')
);

create table public.pa_command_receipts (
  workspace_id uuid not null,
  actor_id uuid not null,
  request_id uuid not null,
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  referral_id uuid not null,
  result_version integer not null check (result_version > 0),
  created_at timestamptz not null default pg_catalog.now(),
  primary key (workspace_id, actor_id, request_id),
  foreign key (workspace_id, actor_id) references public.pa_memberships(workspace_id, user_id),
  foreign key (workspace_id, referral_id) references public.pa_referrals(workspace_id, id)
);

create table pharmassist_private.pa_access_invitations (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  workspace_id uuid not null references public.pa_workspaces(id),
  email text not null unique check (email = lower(btrim(email)) and char_length(email) between 3 and 254 and position('@' in email) > 1),
  role text not null check (role in ('admin', 'clinic', 'pharmacist')),
  clinic_id uuid,
  created_at timestamptz not null default pg_catalog.now(),
  expires_at timestamptz not null default (pg_catalog.now() + interval '7 days'),
  revoked_at timestamptz,
  claimed_by uuid references public.pa_profiles(user_id),
  claimed_at timestamptz,
  foreign key (workspace_id, clinic_id) references public.pa_clinics(workspace_id, id),
  check ((role = 'clinic' and clinic_id is not null) or (role <> 'clinic' and clinic_id is null)),
  check ((claimed_by is null and claimed_at is null) or (claimed_by is not null and claimed_at is not null)),
  check (expires_at > created_at)
);

-- Tenant/foreign-key and common queue indexes; no global patient directory.
create index pa_memberships_clinic_idx on public.pa_memberships(workspace_id, clinic_id);
create index pa_memberships_role_idx on public.pa_memberships(workspace_id, role, approval_status);
create index pa_referrals_clinic_idx on public.pa_referrals(workspace_id, clinic_id, updated_at desc);
create index pa_referrals_assignee_idx on public.pa_referrals(workspace_id, assigned_to, status);
create index pa_referrals_queue_idx on public.pa_referrals(workspace_id, status, created_at desc);
create index pa_referrals_creator_idx on public.pa_referrals(workspace_id, created_by);
create index pa_assignments_referral_idx on public.pa_assignments(workspace_id, referral_id, assigned_at);
create index pa_assignments_pharmacist_idx on public.pa_assignments(workspace_id, pharmacist_id);
create index pa_assignments_assigner_idx on public.pa_assignments(workspace_id, assigned_by);
create index pa_notes_referral_idx on public.pa_notes(workspace_id, referral_id, created_at);
create index pa_notes_author_idx on public.pa_notes(workspace_id, author_id);
create index pa_audit_referral_idx on public.pa_audit_events(workspace_id, referral_id, happened_at desc);
create index pa_audit_actor_idx on public.pa_audit_events(workspace_id, actor_id);
create index pa_receipts_referral_idx on public.pa_command_receipts(workspace_id, referral_id);
create index pa_invitations_clinic_idx on pharmassist_private.pa_access_invitations(workspace_id, clinic_id);
create index pa_invitations_claimant_idx on pharmassist_private.pa_access_invitations(claimed_by);

-- SECURITY DEFINER is necessary here to inspect auth.users and trusted
-- memberships without granting callers access to either administrative surface.
-- All helpers derive the actor from auth.uid(); none accepts an actor/role claim.
create function pharmassist_private.current_user_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select u.id from auth.users as u
  where u.id = (select auth.uid())
    and u.is_anonymous is false
    and coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') <> 'true'
    and (u.email_confirmed_at is not null or u.phone_confirmed_at is not null)
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= pg_catalog.now());
$$;

create function pharmassist_private.active_membership()
returns public.pa_memberships language sql stable security definer set search_path = ''
as $$
  select m.* from public.pa_memberships as m
  where m.user_id = (select pharmassist_private.current_user_id())
    and m.approval_status = 'approved'
    and (m.role <> 'pharmacist' or exists (
      select 1 from public.pa_pharmacist_profiles as p
      where p.workspace_id = m.workspace_id and p.user_id = m.user_id and p.approval_status = 'approved'
    ));
$$;

create function pharmassist_private.in_workspace(p_workspace uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from pharmassist_private.active_membership() as m where m.workspace_id = p_workspace);
$$;

create function pharmassist_private.is_admin(p_workspace uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from pharmassist_private.active_membership() as m where m.workspace_id = p_workspace and m.role = 'admin');
$$;

create function pharmassist_private.can_read_case(p_workspace uuid, p_case uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.pa_referrals as r
    join pharmassist_private.active_membership() as m on m.workspace_id = r.workspace_id
    where r.workspace_id = p_workspace and r.id = p_case
      and (m.role = 'admin' or (m.role = 'clinic' and r.clinic_id = m.clinic_id)
        or (m.role = 'pharmacist' and r.assigned_to = m.user_id))
  );
$$;

create function pharmassist_private.can_read_member(p_workspace uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from pharmassist_private.active_membership() as viewer
    join public.pa_memberships as subject on subject.workspace_id = viewer.workspace_id
    where viewer.workspace_id = p_workspace and subject.user_id = p_user and (
      viewer.role = 'admin' or subject.user_id = viewer.user_id
      or exists (select 1 from public.pa_referrals as r
        where r.workspace_id = p_workspace and (r.assigned_to = p_user or r.created_by = p_user)
          and pharmassist_private.can_read_case(r.workspace_id, r.id))
      or exists (select 1 from public.pa_assignments as a
        where a.workspace_id = p_workspace and (a.pharmacist_id = p_user or a.assigned_by = p_user)
          and pharmassist_private.can_read_case(a.workspace_id, a.referral_id))
      or exists (select 1 from public.pa_notes as n
        where n.workspace_id = p_workspace and n.author_id = p_user
          and pharmassist_private.can_read_case(n.workspace_id, n.referral_id))
      or exists (select 1 from public.pa_audit_events as e
        where e.workspace_id = p_workspace and e.actor_id = p_user and e.referral_id is not null
          and pharmassist_private.can_read_case(e.workspace_id, e.referral_id))
    )
  );
$$;

create function pharmassist_private.can_read_profile(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select p_user = (select pharmassist_private.current_user_id()) or exists (
    select 1 from public.pa_memberships as m
    where m.user_id = p_user and pharmassist_private.can_read_member(m.workspace_id, m.user_id)
  );
$$;

create function pharmassist_private.can_read_clinic(p_workspace uuid, p_clinic uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from pharmassist_private.active_membership() as m
    where m.workspace_id = p_workspace and (
      m.role = 'admin' or (m.role = 'clinic' and m.clinic_id = p_clinic)
      or exists (select 1 from public.pa_referrals as r
        where r.workspace_id = p_workspace and r.clinic_id = p_clinic
          and pharmassist_private.can_read_case(r.workspace_id, r.id))
    )
  );
$$;

create function pharmassist_private.current_actor()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'id', u.id, 'name', coalesce(p.display_name, 'Pharmassist user'), 'email', u.email,
    'role', case when a.user_id is not null then a.role else 'pending' end,
    'approvalStatus', case
      when m.user_id is null then 'pending'
      when m.approval_status <> 'approved' then m.approval_status
      when m.role = 'pharmacist' then coalesce(pp.approval_status, 'pending')
      else m.approval_status end,
    'clinicId', case when a.user_id is not null then a.clinic_id else null end
  )
  from auth.users as u
  left join public.pa_profiles as p on p.user_id = u.id
  left join public.pa_memberships as m on m.user_id = u.id
  left join public.pa_pharmacist_profiles as pp on pp.workspace_id = m.workspace_id and pp.user_id = m.user_id
  left join pharmassist_private.active_membership() as a on a.user_id = u.id
  where u.id = (select pharmassist_private.current_user_id());
$$;

-- Metadata is used for a display name only. Signup never creates a membership,
-- trusted role, clinic access, pharmacist approval, or an invitation.
create function pharmassist_private.create_signup_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.pa_profiles(user_id, display_name)
  values (new.id, coalesce(nullif(pg_catalog.left(pg_catalog.btrim(coalesce(
    new.raw_user_meta_data ->> 'display_name', new.raw_user_meta_data ->> 'full_name', ''
  )), 120), ''), 'Pharmassist user'))
  on conflict (user_id) do nothing;
  return new;
end;
$$;
create trigger pa_after_auth_signup after insert on auth.users
  for each row execute function pharmassist_private.create_signup_profile();

insert into public.pa_profiles(user_id, display_name)
select u.id, coalesce(nullif(pg_catalog.left(pg_catalog.btrim(coalesce(
  u.raw_user_meta_data ->> 'display_name', u.raw_user_meta_data ->> 'full_name', ''
)), 120), ''), 'Pharmassist user') from auth.users as u
on conflict (user_id) do nothing;

create function pharmassist_private.reject_audit_change()
returns trigger language plpgsql security invoker set search_path = ''
as $$ begin
  raise exception using errcode = '55000', message = 'Audit events are append-only.';
end; $$;
create trigger pa_audit_append_only before update or delete on public.pa_audit_events
  for each row execute function pharmassist_private.reject_audit_change();

alter table public.pa_workspaces enable row level security;
alter table public.pa_profiles enable row level security;
alter table public.pa_clinics enable row level security;
alter table public.pa_memberships enable row level security;
alter table public.pa_pharmacist_profiles enable row level security;
alter table public.pa_referrals enable row level security;
alter table public.pa_assignments enable row level security;
alter table public.pa_notes enable row level security;
alter table public.pa_audit_events enable row level security;
alter table public.pa_command_receipts enable row level security;
alter table pharmassist_private.pa_access_invitations enable row level security;

create policy pa_workspace_select on public.pa_workspaces for select to authenticated
  using (pharmassist_private.in_workspace(id));
create policy pa_profile_select on public.pa_profiles for select to authenticated
  using (pharmassist_private.can_read_profile(user_id));
create policy pa_clinic_select on public.pa_clinics for select to authenticated
  using (pharmassist_private.can_read_clinic(workspace_id, id));
create policy pa_membership_select on public.pa_memberships for select to authenticated
  using (user_id = (select pharmassist_private.current_user_id()) or pharmassist_private.can_read_member(workspace_id, user_id));
create policy pa_pharmacist_select on public.pa_pharmacist_profiles for select to authenticated
  using (pharmassist_private.can_read_member(workspace_id, user_id));
create policy pa_referral_select on public.pa_referrals for select to authenticated
  using (pharmassist_private.can_read_case(workspace_id, id));
create policy pa_assignment_select on public.pa_assignments for select to authenticated
  using (pharmassist_private.can_read_case(workspace_id, referral_id));
create policy pa_note_select on public.pa_notes for select to authenticated
  using (pharmassist_private.can_read_case(workspace_id, referral_id));
create policy pa_audit_select on public.pa_audit_events for select to authenticated
  using ((referral_id is not null and pharmassist_private.can_read_case(workspace_id, referral_id))
    or (referral_id is null and pharmassist_private.is_admin(workspace_id)));
-- Receipts and invitations intentionally have no caller-facing RLS policy/grant.
-- No public table has an INSERT/UPDATE/DELETE policy for application roles.

-- The workspace RPC is an invoker: every relational read below still goes
-- through the above RLS policies. Only the actor's own auth email is returned.
create function public.pharmassist_workspace()
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  v_actor jsonb;
  v_workspace uuid;
  v_result jsonb;
begin
  v_actor := pharmassist_private.current_actor();
  if v_actor is null then
    raise exception using errcode = '28000', message = 'Sign in with a verified, non-anonymous account.';
  end if;
  if v_actor ->> 'role' = 'pending' then
    return pg_catalog.jsonb_build_object('actor', v_actor, 'clinics', '[]'::jsonb,
      'users', '[]'::jsonb, 'pharmacists', '[]'::jsonb, 'cases', '[]'::jsonb, 'audit', '[]'::jsonb);
  end if;
  select m.workspace_id into v_workspace from public.pa_memberships as m
    where m.user_id = (select pharmassist_private.current_user_id());
  select pg_catalog.jsonb_build_object(
    'actor', v_actor,
    'clinics', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id', c.id, 'name', c.name) order by c.name)
      from public.pa_clinics as c where c.workspace_id = v_workspace), '[]'::jsonb),
    'users', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', m.user_id, 'name', p.display_name, 'role', m.role,
      'approvalStatus', m.approval_status, 'clinicId', m.clinic_id, 'clinicName', c.name
    ) order by p.display_name) from public.pa_memberships as m
      join public.pa_profiles as p on p.user_id = m.user_id
      left join public.pa_clinics as c on c.workspace_id = m.workspace_id and c.id = m.clinic_id
      where m.workspace_id = v_workspace), '[]'::jsonb),
    'pharmacists', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', pp.user_id, 'name', p.display_name,
      'approvalStatus', case when m.approval_status <> 'approved' then m.approval_status else pp.approval_status end,
      'availability', pp.availability, 'capacity', pp.capacity, 'postcodes', pp.postcodes
    ) order by p.display_name) from public.pa_pharmacist_profiles as pp
      join public.pa_profiles as p on p.user_id = pp.user_id
      join public.pa_memberships as m on m.workspace_id = pp.workspace_id and m.user_id = pp.user_id and m.role = 'pharmacist'
      where pp.workspace_id = v_workspace), '[]'::jsonb),
    'cases', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', r.id, 'reference', 'PA-' || r.reference_number::text,
      'program', r.program, 'patientName', r.patient_name, 'postcode', r.postcode,
      'referralDate', r.referral_date, 'clinicId', r.clinic_id, 'clinicName', c.name,
      'reason', r.reason, 'consent', r.consent, 'originalReferral', r.original_referral,
      'facilityName', r.facility_name, 'status', r.status, 'assignedTo', r.assigned_to,
      'version', r.version, 'createdAt', r.created_at, 'updatedAt', r.updated_at,
      'informationRequest', r.information_request, 'cancellationReason', r.cancellation_reason,
      'cancelledAt', r.cancelled_at, 'reviewStartedAt', r.review_started_at,
      'notes', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', n.id, 'authorId', n.author_id, 'authorName', np.display_name,
        'text', n.body, 'kind', n.kind, 'createdAt', n.created_at
      ) order by n.created_at, n.id) from public.pa_notes as n
        join public.pa_profiles as np on np.user_id = n.author_id
        where n.workspace_id = r.workspace_id and n.referral_id = r.id), '[]'::jsonb),
      'assignmentHistory', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
        'id', a.id, 'pharmacistId', a.pharmacist_id, 'assignedBy', a.assigned_by,
        'assignedAt', a.assigned_at, 'acceptedAt', a.accepted_at,
        'declinedAt', a.declined_at, 'declineReason', a.decline_reason, 'cancelledAt', a.cancelled_at
      ) order by a.assigned_at, a.id) from public.pa_assignments as a
        where a.workspace_id = r.workspace_id and a.referral_id = r.id), '[]'::jsonb)
    ) order by r.updated_at desc, r.id) from public.pa_referrals as r
      join public.pa_clinics as c on c.workspace_id = r.workspace_id and c.id = r.clinic_id
      where r.workspace_id = v_workspace), '[]'::jsonb),
    'audit', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', e.id, 'actorId', e.actor_id, 'actorName', p.display_name,
      'caseId', e.referral_id, 'action', e.action, 'timestamp', e.happened_at,
      'before', e.before_summary, 'after', e.after_summary, 'details', e.details
    ) order by e.happened_at, e.id) from public.pa_audit_events as e
      join public.pa_profiles as p on p.user_id = e.actor_id
      where e.workspace_id = v_workspace), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

create function pharmassist_private.fail(p_code text, p_message text)
returns void language plpgsql security invoker set search_path = ''
as $$ begin
  raise exception using errcode = 'P0001', message = p_code || ': ' || p_message,
    detail = pg_catalog.jsonb_build_object('code', p_code)::text;
end; $$;

create function pharmassist_private.required_text(p_payload jsonb, p_key text, p_min integer, p_max integer)
returns text language plpgsql immutable security invoker set search_path = ''
as $$
declare v_text text;
begin
  if pg_catalog.jsonb_typeof(p_payload -> p_key) is distinct from 'string' then
    perform pharmassist_private.fail('VALIDATION_ERROR', p_key || ' must be text.');
  end if;
  v_text := pg_catalog.btrim(p_payload ->> p_key);
  if pg_catalog.char_length(v_text) not between p_min and p_max then
    perform pharmassist_private.fail('VALIDATION_ERROR', p_key || ' has an invalid length.');
  end if;
  return v_text;
end;
$$;

create function pharmassist_private.required_uuid(p_payload jsonb, p_key text)
returns uuid language plpgsql immutable security invoker set search_path = ''
as $$
declare v_text text;
begin
  v_text := pharmassist_private.required_text(p_payload, p_key, 36, 36);
  if v_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    perform pharmassist_private.fail('VALIDATION_ERROR', p_key || ' must be a UUID.');
  end if;
  return v_text::uuid;
end;
$$;

create function pharmassist_private.only_keys(p_payload jsonb, p_allowed text[])
returns void language plpgsql immutable security invoker set search_path = ''
as $$ begin
  if exists (select 1 from pg_catalog.jsonb_object_keys(p_payload) as k(key) where not k.key = any(p_allowed)) then
    perform pharmassist_private.fail('VALIDATION_ERROR', 'Unexpected fields in the action payload.');
  end if;
end; $$;

create function pharmassist_private.case_summary(p_case public.pa_referrals)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select pg_catalog.jsonb_build_object(
    'status', p_case.status, 'assignedTo', p_case.assigned_to, 'version', p_case.version,
    'consent', p_case.consent, 'originalReferral', p_case.original_referral,
    'noteCount', (select count(*) from public.pa_notes as n where n.workspace_id = p_case.workspace_id and n.referral_id = p_case.id),
    'assignmentCount', (select count(*) from public.pa_assignments as a where a.workspace_id = p_case.workspace_id and a.referral_id = p_case.id)
  );
$$;

-- One transaction owns the case row, transition, note/history, audit and receipt.
-- No client-supplied actor, workspace, timestamp, version increment or audit data
-- is accepted. SHA-256 hashes canonical jsonb; receipts retain no note/patient text.
create function pharmassist_private.execute_command(
  p_command_type text, p_case_id uuid, p_expected_version integer,
  p_payload jsonb, p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid;
  v_member public.pa_memberships%rowtype;
  v_case public.pa_referrals%rowtype;
  v_receipt public.pa_command_receipts%rowtype;
  v_payload jsonb := coalesce(p_payload, '{}'::jsonb);
  v_fingerprint bytea;
  v_before jsonb;
  v_details jsonb := '{}'::jsonb;
  v_now timestamptz := pg_catalog.statement_timestamp();
  v_program text;
  v_name text;
  v_postcode text;
  v_date_text text;
  v_date date;
  v_clinic uuid;
  v_consent text;
  v_original boolean;
  v_facility text;
  v_text text;
  v_pharmacist uuid;
  v_assignment uuid;
  v_note uuid;
  v_note_kind text;
  v_profile_status text;
begin
  v_uid := pharmassist_private.current_user_id();
  if v_uid is null then perform pharmassist_private.fail('FORBIDDEN', 'A verified, non-anonymous account is required.'); end if;
  -- Hold trusted membership/profile approvals through the transaction. A
  -- concurrent suspension waits, rather than racing an already authorised write.
  select m.* into v_member from public.pa_memberships as m where m.user_id = v_uid for share;
  if not found or v_member.approval_status <> 'approved' then
    perform pharmassist_private.fail('FORBIDDEN', 'An approved workspace membership is required.');
  end if;
  if v_member.role = 'pharmacist' then
    select p.approval_status into v_profile_status from public.pa_pharmacist_profiles as p
      where p.workspace_id = v_member.workspace_id and p.user_id = v_uid for share;
    if not found or v_profile_status <> 'approved' then
      perform pharmassist_private.fail('FORBIDDEN', 'An approved pharmacist profile is required.');
    end if;
  end if;
  if p_request_id is null or pg_catalog.jsonb_typeof(v_payload) is distinct from 'object' then
    perform pharmassist_private.fail('VALIDATION_ERROR', 'An object payload and unique request ID are required.');
  end if;
  if p_command_type is null or not p_command_type = any(array[
    'CREATE_REFERRAL', 'REQUEST_INFORMATION', 'MARK_READY', 'ASSIGN', 'ACCEPT', 'DECLINE', 'START_REVIEW', 'CANCEL', 'ADD_NOTE'
  ]) then perform pharmassist_private.fail('VALIDATION_ERROR', 'Unknown workflow action.'); end if;

  -- Authorise the command itself before checking a replay receipt. A role change
  -- must not turn an old success into a reusable privilege.
  if (p_command_type in ('CREATE_REFERRAL', 'CANCEL') and v_member.role not in ('admin', 'clinic'))
    or (p_command_type in ('REQUEST_INFORMATION', 'MARK_READY', 'ASSIGN') and v_member.role <> 'admin')
    or (p_command_type in ('ACCEPT', 'DECLINE', 'START_REVIEW') and v_member.role <> 'pharmacist') then
    perform pharmassist_private.fail('FORBIDDEN', 'Your role cannot perform this action.');
  end if;
  if p_command_type = 'CREATE_REFERRAL' then
    if p_case_id is not null or p_expected_version is not null then
      perform pharmassist_private.fail('VALIDATION_ERROR', 'New referrals do not take a case ID or version.');
    end if;
  elsif p_case_id is null or p_expected_version is null or p_expected_version < 1 then
    perform pharmassist_private.fail('VALIDATION_ERROR', 'The case ID and its current version are required.');
  end if;

  v_fingerprint := pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'commandType', p_command_type, 'caseId', p_case_id,
    'expectedVersion', p_expected_version, 'payload', v_payload
  )::text, 'UTF8'));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    v_member.workspace_id::text || '/' || v_uid::text || '/' || p_request_id::text, 0
  ));
  select cr.* into v_receipt from public.pa_command_receipts as cr
    where cr.workspace_id = v_member.workspace_id and cr.actor_id = v_uid and cr.request_id = p_request_id;
  if found then
    if v_receipt.request_fingerprint <> v_fingerprint then
      perform pharmassist_private.fail('IDEMPOTENCY_KEY_REUSED', 'This request ID was already used with different action details.');
    end if;
    -- A pharmacist who declined/relinquished a case, or a moved clinic user,
    -- cannot recover even a receipt after losing access to that case.
    select r.* into v_case from public.pa_referrals as r
      where r.workspace_id = v_member.workspace_id and r.id = v_receipt.referral_id for update;
    if not found or not pharmassist_private.can_read_case(v_member.workspace_id, v_receipt.referral_id) then
      perform pharmassist_private.fail('FORBIDDEN', 'You no longer have access to this referral.');
    end if;
    return pg_catalog.jsonb_build_object('caseId', v_receipt.referral_id, 'version', v_receipt.result_version);
  end if;

  if p_command_type <> 'CREATE_REFERRAL' then
    select r.* into v_case from public.pa_referrals as r
      where r.workspace_id = v_member.workspace_id and r.id = p_case_id for update;
    if not found or (v_member.role = 'admin'
      or (v_member.role = 'clinic' and v_case.clinic_id = v_member.clinic_id)
      or (v_member.role = 'pharmacist' and v_case.assigned_to = v_uid)) is not true then
      perform pharmassist_private.fail('FORBIDDEN', 'You cannot access this referral.');
    end if;
    if v_case.version <> p_expected_version then
      perform pharmassist_private.fail('VERSION_CONFLICT', 'This referral changed. Reload it before trying again.');
    end if;
    v_before := pharmassist_private.case_summary(v_case);
  end if;

  case p_command_type
    when 'CREATE_REFERRAL' then
      perform pharmassist_private.only_keys(v_payload, array['program','patientName','postcode','referralDate','clinicId','reason','consent','originalReferral','facilityName']);
      v_program := pharmassist_private.required_text(v_payload, 'program', 3, 4);
      if v_program not in ('HMR', 'RMMR') then perform pharmassist_private.fail('VALIDATION_ERROR', 'Select HMR or RMMR.'); end if;
      v_name := pharmassist_private.required_text(v_payload, 'patientName', 6, 120);
      if v_name !~* '^TEST[[:space:]_:-]' then perform pharmassist_private.fail('VALIDATION_ERROR', 'Use a fictional name beginning with TEST.'); end if;
      v_postcode := pharmassist_private.required_text(v_payload, 'postcode', 4, 4);
      if v_postcode !~ '^[0-9]{4}$' then perform pharmassist_private.fail('VALIDATION_ERROR', 'Use a four-digit postcode.'); end if;
      v_date_text := pharmassist_private.required_text(v_payload, 'referralDate', 10, 10);
      if v_date_text !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then perform pharmassist_private.fail('VALIDATION_ERROR', 'Use YYYY-MM-DD for the referral date.'); end if;
      begin
        v_date := v_date_text::date;
      exception when invalid_datetime_format or datetime_field_overflow then
        perform pharmassist_private.fail('VALIDATION_ERROR', 'Referral date must be a real calendar date.');
      end;
      if pg_catalog.to_char(v_date, 'YYYY-MM-DD') <> v_date_text then
        perform pharmassist_private.fail('VALIDATION_ERROR', 'Referral date must be a real calendar date.');
      end if;
      if v_member.role = 'clinic' then
        v_clinic := v_member.clinic_id;
        if v_payload ->> 'clinicId' is not null and pharmassist_private.required_uuid(v_payload, 'clinicId') <> v_clinic then
          perform pharmassist_private.fail('FORBIDDEN', 'A clinic can create only its own referrals.');
        end if;
      else v_clinic := pharmassist_private.required_uuid(v_payload, 'clinicId'); end if;
      if not exists (select 1 from public.pa_clinics as c where c.workspace_id = v_member.workspace_id and c.id = v_clinic) then
        perform pharmassist_private.fail('VALIDATION_ERROR', 'Select a clinic in this workspace.');
      end if;
      v_text := pharmassist_private.required_text(v_payload, 'reason', 5, 2000);
      v_consent := pharmassist_private.required_text(v_payload, 'consent', 7, 10);
      if v_consent not in ('pending', 'documented') then perform pharmassist_private.fail('VALIDATION_ERROR', 'Consent must be pending or documented.'); end if;
      if pg_catalog.jsonb_typeof(v_payload -> 'originalReferral') is distinct from 'boolean' then
        perform pharmassist_private.fail('VALIDATION_ERROR', 'Original referral evidence must be true or false.');
      end if;
      v_original := (v_payload ->> 'originalReferral')::boolean;
      v_facility := case when v_program = 'RMMR' then pharmassist_private.required_text(v_payload, 'facilityName', 2, 120) else '' end;
      insert into public.pa_referrals(workspace_id, program, patient_name, postcode, referral_date, clinic_id,
        reason, consent, original_referral, facility_name, created_by, created_at, updated_at)
      values(v_member.workspace_id, v_program, v_name, v_postcode, v_date, v_clinic,
        v_text, v_consent, v_original, v_facility, v_uid, v_now, v_now)
      returning * into v_case;

    when 'REQUEST_INFORMATION' then
      perform pharmassist_private.only_keys(v_payload, array['reason']);
      if v_case.status not in ('received', 'needs_information', 'ready_to_assign') then perform pharmassist_private.fail('INVALID_TRANSITION', 'Information can be requested only during intake.'); end if;
      v_text := pharmassist_private.required_text(v_payload, 'reason', 3, 2000);
      v_case.status := 'needs_information';
      v_case.information_request := v_text;
      v_note_kind := 'information_request';

    when 'MARK_READY' then
      perform pharmassist_private.only_keys(v_payload, array['consent','originalReferral']);
      if v_case.status not in ('received', 'needs_information') then perform pharmassist_private.fail('INVALID_TRANSITION', 'This referral cannot be marked ready at its current stage.'); end if;
      if v_payload ? 'consent' then v_case.consent := pharmassist_private.required_text(v_payload, 'consent', 7, 10); end if;
      if v_payload ? 'originalReferral' then
        if pg_catalog.jsonb_typeof(v_payload -> 'originalReferral') is distinct from 'boolean' then perform pharmassist_private.fail('VALIDATION_ERROR', 'Original referral evidence must be true or false.'); end if;
        v_case.original_referral := (v_payload ->> 'originalReferral')::boolean;
      end if;
      if v_case.consent <> 'documented' or v_case.original_referral is not true then
        perform pharmassist_private.fail('VALIDATION_ERROR', 'Document synthetic consent and original referral evidence before allocation.');
      end if;
      v_case.status := 'ready_to_assign';
      v_case.information_request := null;

    when 'ASSIGN' then
      perform pharmassist_private.only_keys(v_payload, array['pharmacistId']);
      if v_case.status <> 'ready_to_assign' then perform pharmassist_private.fail('INVALID_TRANSITION', 'Only ready referrals can be allocated.'); end if;
      v_pharmacist := pharmassist_private.required_uuid(v_payload, 'pharmacistId');
      perform 1 from public.pa_memberships as m
        join public.pa_pharmacist_profiles as p on p.workspace_id = m.workspace_id and p.user_id = m.user_id
        where m.workspace_id = v_member.workspace_id and m.user_id = v_pharmacist and m.role = 'pharmacist'
          and m.approval_status = 'approved' and p.approval_status = 'approved' for share of m, p;
      if not found then perform pharmassist_private.fail('VALIDATION_ERROR', 'Select an approved pharmacist in this workspace.'); end if;
      insert into public.pa_assignments(workspace_id, referral_id, pharmacist_id, assigned_by, assigned_at)
        values(v_member.workspace_id, v_case.id, v_pharmacist, v_uid, v_now) returning id into v_assignment;
      v_case.assigned_to := v_pharmacist;
      v_case.status := 'allocated';
      v_details := pg_catalog.jsonb_build_object('assignmentId', v_assignment, 'pharmacistId', v_pharmacist);

    when 'ACCEPT' then
      perform pharmassist_private.only_keys(v_payload, array[]::text[]);
      if v_case.status <> 'allocated' then perform pharmassist_private.fail('INVALID_TRANSITION', 'Only an allocated referral can be accepted.'); end if;
      update public.pa_assignments as a set accepted_at = v_now
        where a.workspace_id = v_member.workspace_id and a.referral_id = v_case.id and a.pharmacist_id = v_uid
          and a.declined_at is null and a.cancelled_at is null and a.accepted_at is null returning a.id into v_assignment;
      if not found then perform pharmassist_private.fail('INVALID_STATE', 'The active assignment is missing.'); end if;
      v_case.status := 'accepted';
      v_details := pg_catalog.jsonb_build_object('assignmentId', v_assignment);

    when 'DECLINE' then
      perform pharmassist_private.only_keys(v_payload, array['reason']);
      if v_case.status <> 'allocated' then perform pharmassist_private.fail('INVALID_TRANSITION', 'Only an allocated referral can be declined.'); end if;
      v_text := pharmassist_private.required_text(v_payload, 'reason', 3, 2000);
      update public.pa_assignments as a set declined_at = v_now, decline_reason = v_text
        where a.workspace_id = v_member.workspace_id and a.referral_id = v_case.id and a.pharmacist_id = v_uid
          and a.declined_at is null and a.cancelled_at is null and a.accepted_at is null returning a.id into v_assignment;
      if not found then perform pharmassist_private.fail('INVALID_STATE', 'The active assignment is missing.'); end if;
      v_case.assigned_to := null;
      v_case.status := 'ready_to_assign';
      v_note_kind := 'decline';
      v_details := pg_catalog.jsonb_build_object('assignmentId', v_assignment);

    when 'START_REVIEW' then
      perform pharmassist_private.only_keys(v_payload, array[]::text[]);
      if v_case.status <> 'accepted' then perform pharmassist_private.fail('INVALID_TRANSITION', 'Accept the referral before starting its review.'); end if;
      v_case.status := 'in_progress';
      v_case.review_started_at := v_now;

    when 'CANCEL' then
      perform pharmassist_private.only_keys(v_payload, array['reason']);
      if v_case.status not in ('received', 'needs_information', 'ready_to_assign', 'allocated') then
        perform pharmassist_private.fail('INVALID_TRANSITION', 'Cancellation is available only before acceptance.');
      end if;
      v_text := pharmassist_private.required_text(v_payload, 'reason', 3, 2000);
      if v_case.assigned_to is not null then
        update public.pa_assignments as a set cancelled_at = v_now
          where a.workspace_id = v_member.workspace_id and a.referral_id = v_case.id and a.pharmacist_id = v_case.assigned_to
            and a.declined_at is null and a.cancelled_at is null and a.accepted_at is null returning a.id into v_assignment;
        if not found then perform pharmassist_private.fail('INVALID_STATE', 'The active assignment is missing.'); end if;
      end if;
      v_case.status := 'cancelled';
      v_case.cancellation_reason := v_text;
      v_case.cancelled_at := v_now;
      v_note_kind := 'cancellation';

    when 'ADD_NOTE' then
      perform pharmassist_private.only_keys(v_payload, array['text']);
      v_text := pharmassist_private.required_text(v_payload, 'text', 1, 4000);
      v_note_kind := 'note';
  end case;

  if v_note_kind is not null then
    insert into public.pa_notes(workspace_id, referral_id, author_id, body, kind, created_at)
      values(v_member.workspace_id, v_case.id, v_uid, v_text, v_note_kind, v_now) returning id into v_note;
    v_details := v_details || pg_catalog.jsonb_build_object('noteId', v_note);
  end if;
  if p_command_type <> 'CREATE_REFERRAL' then
    update public.pa_referrals as r set
      status = v_case.status, assigned_to = v_case.assigned_to,
      consent = v_case.consent, original_referral = v_case.original_referral,
      information_request = v_case.information_request, cancellation_reason = v_case.cancellation_reason,
      cancelled_at = v_case.cancelled_at, review_started_at = v_case.review_started_at,
      version = r.version + 1, updated_at = v_now
      where r.workspace_id = v_member.workspace_id and r.id = v_case.id returning r.* into v_case;
  end if;
  insert into public.pa_audit_events(workspace_id, referral_id, actor_id, action, happened_at, before_summary, after_summary, details)
    values(v_member.workspace_id, v_case.id, v_uid, p_command_type, v_now, v_before,
      pharmassist_private.case_summary(v_case), v_details);
  insert into public.pa_command_receipts(workspace_id, actor_id, request_id, request_fingerprint, referral_id, result_version, created_at)
    values(v_member.workspace_id, v_uid, p_request_id, v_fingerprint, v_case.id, v_case.version, v_now);
  return pg_catalog.jsonb_build_object('caseId', v_case.id, 'version', v_case.version);
end;
$$;

create function public.pharmassist_command(command_type text, case_id uuid, expected_version integer, payload jsonb, request_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pharmassist_private.execute_command(command_type, case_id, expected_version, payload, request_id); $$;

-- Invitations are provisioned by the trusted database operator only. This is
-- never a "first user wins" path. The actual verified auth.users email is used;
-- editable user metadata and JWT email/role strings cannot grant membership.
create function pharmassist_private.accept_invitation()
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid;
  v_email text;
  v_invite pharmassist_private.pa_access_invitations%rowtype;
  v_existing public.pa_memberships%rowtype;
  v_had_membership boolean;
  v_before jsonb;
  v_now timestamptz := pg_catalog.statement_timestamp();
begin
  v_uid := pharmassist_private.current_user_id();
  if v_uid is null then return false; end if;
  select lower(btrim(u.email)) into v_email from auth.users as u
    where u.id = v_uid and u.email_confirmed_at is not null and u.is_anonymous is false;
  if v_email is null then return false; end if;

  select i.* into v_invite from pharmassist_private.pa_access_invitations as i
    where i.email = v_email and i.claimed_by is null and i.revoked_at is null and i.expires_at > v_now
    for update;
  if not found then return false; end if;

  select m.* into v_existing from public.pa_memberships as m where m.user_id = v_uid for update;
  v_had_membership := found;
  if v_had_membership then
    if v_existing.approval_status = 'suspended'
      or v_existing.workspace_id is distinct from v_invite.workspace_id
      or v_existing.role is distinct from v_invite.role
      or v_existing.clinic_id is distinct from v_invite.clinic_id then
      return false;
    end if;
    v_before := pg_catalog.jsonb_build_object('role', v_existing.role, 'approvalStatus', v_existing.approval_status);
    update public.pa_memberships as m set approval_status = 'approved', updated_at = v_now
      where m.workspace_id = v_invite.workspace_id and m.user_id = v_uid;
  else
    insert into public.pa_memberships(workspace_id, user_id, role, approval_status, clinic_id, created_at, updated_at)
      values(v_invite.workspace_id, v_uid, v_invite.role, 'approved', v_invite.clinic_id, v_now, v_now);
  end if;

  if v_invite.role = 'pharmacist' then
    -- Role invitation does not assert professional credential approval. A new
    -- pharmacist profile remains pending until a trusted operator approves it.
    -- An existing suspended profile is never overwritten or reactivated here.
    insert into public.pa_pharmacist_profiles(workspace_id, user_id)
      values(v_invite.workspace_id, v_uid) on conflict (workspace_id, user_id) do nothing;
  end if;
  update pharmassist_private.pa_access_invitations as i set claimed_by = v_uid, claimed_at = v_now
    where i.id = v_invite.id;
  insert into public.pa_audit_events(workspace_id, actor_id, action, happened_at, before_summary, after_summary, details)
    values(v_invite.workspace_id, v_uid, 'ACCEPT_INVITATION', v_now, v_before,
      pg_catalog.jsonb_build_object('role', v_invite.role, 'approvalStatus', 'approved'),
      pg_catalog.jsonb_build_object('invitationId', v_invite.id));
  return true;
end;
$$;

create function public.pharmassist_accept_invitation()
returns boolean language sql security invoker set search_path = ''
as $$ select pharmassist_private.accept_invitation(); $$;

-- Remove Supabase's possible default table/function grants explicitly. RLS is
-- an additional read boundary, never the sole barrier to direct app writes.
revoke all on table public.pa_workspaces, public.pa_profiles, public.pa_clinics,
  public.pa_memberships, public.pa_pharmacist_profiles, public.pa_referrals,
  public.pa_assignments, public.pa_notes, public.pa_audit_events,
  public.pa_command_receipts from public, anon, authenticated;
revoke all on table pharmassist_private.pa_access_invitations from public, anon, authenticated;
revoke all on sequence public.pa_referrals_reference_number_seq from public, anon, authenticated;

grant select on table public.pa_workspaces, public.pa_profiles, public.pa_clinics,
  public.pa_memberships, public.pa_pharmacist_profiles, public.pa_referrals,
  public.pa_assignments, public.pa_notes, public.pa_audit_events to authenticated;

revoke all on all functions in schema pharmassist_private from public, anon, authenticated;
alter default privileges in schema pharmassist_private revoke execute on functions from public;
revoke all on function public.pharmassist_workspace(),
  public.pharmassist_command(text, uuid, integer, jsonb, uuid),
  public.pharmassist_accept_invitation() from public, anon, authenticated;

-- USAGE lets invoker RPCs and RLS call their explicitly granted private helpers.
-- The schema itself stays outside the Data API's exposed-schema configuration.
grant usage on schema pharmassist_private to authenticated;
grant execute on function
  pharmassist_private.current_user_id(), pharmassist_private.in_workspace(uuid),
  pharmassist_private.is_admin(uuid), pharmassist_private.can_read_case(uuid, uuid),
  pharmassist_private.can_read_member(uuid, uuid), pharmassist_private.can_read_profile(uuid),
  pharmassist_private.can_read_clinic(uuid, uuid), pharmassist_private.current_actor(),
  pharmassist_private.execute_command(text, uuid, integer, jsonb, uuid),
  pharmassist_private.accept_invitation() to authenticated;
grant execute on function public.pharmassist_workspace(),
  public.pharmassist_command(text, uuid, integer, jsonb, uuid),
  public.pharmassist_accept_invitation() to authenticated;

comment on table public.pa_memberships is
  'v0.4: one trusted workspace membership per auth user; signup does not create or approve membership.';
comment on table public.pa_pharmacist_profiles is
  'Operational availability/capacity only. Neither approval_status nor capacity certifies clinical or PPA eligibility.';
comment on table public.pa_referrals is
  'SYNTHETIC development referrals only. TEST names and four-digit postcode format are enforced; clinical eligibility is not evaluated.';
comment on table public.pa_command_receipts is
  'Private command idempotency: SHA-256 of canonical request, scoped to authenticated actor and workspace; no patient payload retained.';
comment on schema pharmassist_private is
  'Internal security-definer helpers and invitations. Never add to Supabase/PostgREST exposed schemas.';

insert into public.pa_workspaces(slug, name) values ('pharmassist-development', 'Pharmassist Development');
-- No patients, clinics, staff, memberships or invitations are seeded. The owner
-- invitation is separately created by the operator from verified ownership data.

notify pgrst, 'reload schema';
commit;
