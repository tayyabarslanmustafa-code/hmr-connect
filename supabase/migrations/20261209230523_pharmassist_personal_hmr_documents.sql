-- Pharmassist v0.5: owner-only, SYNTHETIC personal HMR documents.
-- This account records file ownership, not pharmacist registration, program
-- eligibility, or permission to enter real patient records. It creates no
-- pa_membership and does not change the shared coordination workflow.
-- Private helpers must remain outside the PostgREST exposed schemas.
-- File bytes are managed exclusively through the authenticated Storage API.

begin;

create table public.pa_personal_accounts (
  user_id uuid primary key references public.pa_profiles(user_id),
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now()
);

create table public.pa_personal_hmrs (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references public.pa_personal_accounts(user_id),
  reference_number bigint generated always as identity (start with 1001) unique,
  patient_label text not null check (
    patient_label = btrim(patient_label)
    and char_length(patient_label) between 6 and 120
    and patient_label ~* '^TEST[[:space:]_:-]'
    and patient_label !~ '[[:cntrl:]]'
  ),
  title text not null check (title = btrim(title) and char_length(title) between 2 and 160 and title !~ '[[:cntrl:]]'),
  created_at timestamptz not null default pg_catalog.now(),
  unique (owner_id, id)
);

create table public.pa_personal_documents (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references public.pa_personal_accounts(user_id),
  hmr_id uuid not null,
  kind text not null check (kind in ('referral', 'consent', 'report', 'other')),
  file_name text not null check (
    file_name = btrim(file_name) and char_length(file_name) between 1 and 180
    and file_name !~ '[[:cntrl:]/\\]' and file_name not in ('.', '..')
  ),
  mime_type text not null check (mime_type in (
    'application/pdf', 'image/jpeg', 'image/png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  )),
  size_bytes bigint not null check (size_bytes between 1 and 20971520),
  bucket_id text not null default 'pharmassist-hmr-documents' check (bucket_id = 'pharmassist-hmr-documents'),
  path text not null unique,
  status text not null default 'reserved' check (status in ('reserved', 'ready', 'rejected', 'abandoned')),
  expires_at timestamptz not null,
  storage_object_id uuid,
  storage_version text,
  actual_size_bytes bigint,
  actual_mime_type text,
  rejection_code text check (rejection_code is null or rejection_code = 'INVALID_UPLOAD'),
  created_at timestamptz not null default pg_catalog.now(),
  finalized_at timestamptz,
  abandoned_at timestamptz,
  unique (owner_id, id),
  foreign key (owner_id, hmr_id) references public.pa_personal_hmrs(owner_id, id),
  check (expires_at > created_at),
  check (
    (mime_type = 'application/pdf' and lower(file_name) ~ '\.pdf$')
    or (mime_type = 'image/jpeg' and lower(file_name) ~ '\.jpe?g$')
    or (mime_type = 'image/png' and lower(file_name) ~ '\.png$')
    or (mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' and lower(file_name) ~ '\.docx$')
  ),
  check (path = owner_id::text || '/' || hmr_id::text || '/' || id::text ||
    case mime_type when 'application/pdf' then '.pdf' when 'image/jpeg' then '.jpg'
      when 'image/png' then '.png' else '.docx' end),
  check (
    (status = 'ready' and storage_object_id is not null and actual_size_bytes is not null
      and actual_size_bytes = size_bytes and actual_mime_type is not null
      and actual_mime_type = mime_type and finalized_at is not null
      and rejection_code is null and abandoned_at is null)
    or (status = 'reserved' and storage_object_id is null and storage_version is null
      and actual_size_bytes is null and actual_mime_type is null and finalized_at is null
      and rejection_code is null and abandoned_at is null)
    or (status = 'rejected' and storage_object_id is null and storage_version is null
      and actual_size_bytes is null and actual_mime_type is null and finalized_at is null
      and rejection_code is not null and rejection_code = 'INVALID_UPLOAD' and abandoned_at is null)
    or (status = 'abandoned' and storage_object_id is null and storage_version is null
      and actual_size_bytes is null and actual_mime_type is null and finalized_at is null
      and abandoned_at is not null)
  )
);

create table pharmassist_private.pa_personal_command_receipts (
  owner_id uuid not null references public.pa_personal_accounts(user_id),
  request_id uuid not null,
  action text not null check (action in ('CREATE_PERSONAL_HMR', 'RESERVE_PERSONAL_DOCUMENT')),
  request_fingerprint bytea not null check (octet_length(request_fingerprint) = 32),
  hmr_id uuid not null,
  document_id uuid,
  result jsonb not null check (jsonb_typeof(result) = 'object'),
  created_at timestamptz not null default pg_catalog.now(),
  primary key (owner_id, request_id),
  foreign key (owner_id, hmr_id) references public.pa_personal_hmrs(owner_id, id),
  foreign key (owner_id, document_id) references public.pa_personal_documents(owner_id, id),
  check ((action = 'CREATE_PERSONAL_HMR' and document_id is null)
    or (action = 'RESERVE_PERSONAL_DOCUMENT' and document_id is not null))
);

create table pharmassist_private.pa_personal_audit_events (
  id uuid primary key default pg_catalog.gen_random_uuid(),
  owner_id uuid not null references public.pa_personal_accounts(user_id),
  hmr_id uuid,
  document_id uuid,
  action text not null check (action in (
    'OPEN_PERSONAL_ACCOUNT', 'CREATE_PERSONAL_HMR', 'RESERVE_PERSONAL_DOCUMENT',
    'FINALIZE_PERSONAL_DOCUMENT', 'REJECT_PERSONAL_DOCUMENT', 'ABANDON_PERSONAL_UPLOAD'
  )),
  happened_at timestamptz not null default pg_catalog.now(),
  details jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object'),
  foreign key (owner_id, hmr_id) references public.pa_personal_hmrs(owner_id, id),
  foreign key (owner_id, document_id) references public.pa_personal_documents(owner_id, id)
);

create index pa_personal_hmrs_owner_created_idx on public.pa_personal_hmrs(owner_id, created_at desc);
create index pa_personal_documents_hmr_idx on public.pa_personal_documents(owner_id, hmr_id, created_at desc);
create index pa_personal_documents_pending_idx on public.pa_personal_documents(owner_id, status, expires_at) where status <> 'ready';
create index pa_personal_receipts_hmr_idx on pharmassist_private.pa_personal_command_receipts(owner_id, hmr_id);
create index pa_personal_receipts_document_idx on pharmassist_private.pa_personal_command_receipts(owner_id, document_id);
create index pa_personal_audit_hmr_idx on pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, happened_at desc);
create index pa_personal_audit_document_idx on pharmassist_private.pa_personal_audit_events(owner_id, document_id);

-- Unlike the earlier shared-workflow identity helper, this file workspace
-- requires a verified EMAIL and a still-live session on every database request.
-- Claims select identity/session only; roles and account status are read live.
create function pharmassist_private.personal_user_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select u.id
  from auth.users as u
  join auth.sessions as s on s.user_id = u.id
  where u.id = (select auth.uid())
    and u.email is not null and u.email <> '' and u.email_confirmed_at is not null
    and u.is_anonymous is false
    and coalesce((select auth.jwt()) ->> 'is_anonymous', 'false') <> 'true'
    and u.deleted_at is null
    and (u.banned_until is null or u.banned_until <= pg_catalog.now())
    and s.id = case
      when ((select auth.jwt()) ->> 'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then ((select auth.jwt()) ->> 'session_id')::uuid else null end
    and (s.not_after is null or s.not_after > pg_catalog.now());
$$;

create function pharmassist_private.personal_account_id()
returns uuid language sql stable security definer set search_path = ''
as $$
  select a.user_id from public.pa_personal_accounts as a
  where a.user_id = (select pharmassist_private.personal_user_id()) and a.status = 'active';
$$;

-- Internal mutation helper. Serializing commands on the owner row makes
-- actor-scoped idempotency atomic and prevents concurrent account suspension
-- from racing an authorized metadata command. Never granted to app roles.
create function pharmassist_private.lock_personal_account()
returns uuid language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid; v_status text;
begin
  v_uid := pharmassist_private.personal_user_id();
  if v_uid is null then
    perform pharmassist_private.fail('AUTH_REQUIRED', 'Sign in with a verified email and an active session.');
  end if;
  select a.status into v_status from public.pa_personal_accounts as a where a.user_id = v_uid for update;
  if not found or v_status <> 'active' then
    perform pharmassist_private.fail('FORBIDDEN', 'An active personal file account is required.');
  end if;
  return v_uid;
end;
$$;

create function pharmassist_private.personal_account_summary()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare v_uid uuid; v_account public.pa_personal_accounts;
begin
  v_uid := pharmassist_private.personal_user_id();
  if v_uid is null then
    perform pharmassist_private.fail('AUTH_REQUIRED', 'Sign in with a verified email and an active session.');
  end if;
  select a.* into v_account from public.pa_personal_accounts as a where a.user_id = v_uid;
  if not found then return null; end if;
  if v_account.status <> 'active' then
    perform pharmassist_private.fail('FORBIDDEN', 'This personal file account is unavailable.');
  end if;
  return (select pg_catalog.jsonb_build_object(
    'userId', v_uid, 'displayName', p.display_name,
    'accountType', 'personal_pharmacist', 'professionalApproval', 'not_verified',
    'status', v_account.status, 'createdAt', v_account.created_at
  ) from public.pa_profiles as p where p.user_id = v_uid);
end;
$$;

alter table public.pa_personal_accounts enable row level security;
alter table public.pa_personal_hmrs enable row level security;
alter table public.pa_personal_documents enable row level security;
alter table pharmassist_private.pa_personal_command_receipts enable row level security;
alter table pharmassist_private.pa_personal_audit_events enable row level security;

create policy pa_personal_account_select on public.pa_personal_accounts for select to authenticated
  using (user_id = (select pharmassist_private.personal_account_id()));
create policy pa_personal_hmr_select on public.pa_personal_hmrs for select to authenticated
  using (owner_id = (select pharmassist_private.personal_account_id()));
create policy pa_personal_document_select on public.pa_personal_documents for select to authenticated
  using (owner_id = (select pharmassist_private.personal_account_id()));
-- No public metadata write policies; no private receipt/audit grants or policies.

create function pharmassist_private.open_personal_account()
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid; v_created integer; v_status text;
begin
  v_uid := pharmassist_private.personal_user_id();
  if v_uid is null then
    perform pharmassist_private.fail('AUTH_REQUIRED', 'Sign in with a verified email and an active session.');
  end if;
  insert into public.pa_personal_accounts(user_id) values(v_uid) on conflict(user_id) do nothing;
  get diagnostics v_created = row_count;
  select a.status into v_status from public.pa_personal_accounts as a where a.user_id = v_uid for update;
  if v_status <> 'active' then
    perform pharmassist_private.fail('FORBIDDEN', 'This personal file account is unavailable.');
  end if;
  if v_created = 1 then
    insert into pharmassist_private.pa_personal_audit_events(owner_id, action)
      values(v_uid, 'OPEN_PERSONAL_ACCOUNT');
  end if;
  return pharmassist_private.personal_account_summary();
end;
$$;

create function public.pharmassist_open_personal_account()
returns jsonb language sql security invoker set search_path = ''
as $$ select pharmassist_private.open_personal_account(); $$;

create function public.pharmassist_personal_workspace()
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare v_account jsonb; v_owner uuid;
begin
  v_account := pharmassist_private.personal_account_summary();
  if v_account is null then
    return pg_catalog.jsonb_build_object('account', null, 'hmrs', '[]'::jsonb, 'documents', '[]'::jsonb);
  end if;
  v_owner := (v_account ->> 'userId')::uuid;
  return pg_catalog.jsonb_build_object(
    'account', v_account,
    'hmrs', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', h.id, 'reference', 'HMR-' || h.reference_number::text,
      'patientLabel', h.patient_label, 'title', h.title, 'createdAt', h.created_at
    ) order by h.created_at desc, h.id) from public.pa_personal_hmrs as h
      where h.owner_id = v_owner), '[]'::jsonb),
    'documents', coalesce((select pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
      'id', d.id, 'hmrId', d.hmr_id, 'kind', d.kind, 'fileName', d.file_name,
      'mimeType', d.mime_type, 'sizeBytes', d.size_bytes, 'status', d.status,
      'bucket', d.bucket_id, 'path', d.path, 'createdAt', d.created_at,
      'expiresAt', d.expires_at, 'finalizedAt', d.finalized_at,
      'abandonedAt', d.abandoned_at, 'rejectionCode', d.rejection_code
    ) order by d.created_at desc, d.id) from public.pa_personal_documents as d
      where d.owner_id = v_owner), '[]'::jsonb)
  );
end;
$$;

create function pharmassist_private.create_personal_hmr(p_payload jsonb, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid; v_patient text; v_title text; v_fingerprint bytea;
  v_receipt pharmassist_private.pa_personal_command_receipts;
  v_hmr_id uuid; v_result jsonb;
begin
  v_uid := pharmassist_private.lock_personal_account();
  if p_request_id is null or pg_catalog.jsonb_typeof(p_payload) is distinct from 'object'
    or pg_catalog.jsonb_typeof(p_payload -> 'patientLabel') is distinct from 'string'
    or pg_catalog.jsonb_typeof(p_payload -> 'title') is distinct from 'string' then
    perform pharmassist_private.fail('VALIDATION', 'A request ID, test patient label and folder title are required.');
  end if;
  if exists (select 1 from pg_catalog.jsonb_object_keys(p_payload) as k(key)
    where k.key not in ('patientLabel', 'title')) then
    perform pharmassist_private.fail('VALIDATION', 'Unexpected folder fields.');
  end if;
  v_patient := pg_catalog.btrim(p_payload ->> 'patientLabel');
  v_title := pg_catalog.btrim(p_payload ->> 'title');
  if pg_catalog.char_length(v_patient) not between 6 and 120
    or v_patient !~* '^TEST[[:space:]_:-]' or v_patient ~ '[[:cntrl:]]'
    or pg_catalog.char_length(v_title) not between 2 and 160 or v_title ~ '[[:cntrl:]]' then
    perform pharmassist_private.fail('VALIDATION', 'Use a TEST patient label (6–120 characters) and a folder title (2–160 characters).');
  end if;
  v_fingerprint := pg_catalog.sha256(pg_catalog.convert_to(
    pg_catalog.jsonb_build_object('action', 'CREATE_PERSONAL_HMR', 'payload', p_payload)::text, 'UTF8'));
  select r.* into v_receipt from pharmassist_private.pa_personal_command_receipts as r
    where r.owner_id = v_uid and r.request_id = p_request_id;
  if found then
    if v_receipt.request_fingerprint is distinct from v_fingerprint then
      perform pharmassist_private.fail('IDEMPOTENCY_CONFLICT', 'This request ID was already used for a different action.');
    end if;
    return v_receipt.result;
  end if;
  insert into public.pa_personal_hmrs(owner_id, patient_label, title)
    values(v_uid, v_patient, v_title) returning id into v_hmr_id;
  v_result := pg_catalog.jsonb_build_object('hmrId', v_hmr_id);
  insert into pharmassist_private.pa_personal_command_receipts(owner_id, request_id, action, request_fingerprint, hmr_id, result)
    values(v_uid, p_request_id, 'CREATE_PERSONAL_HMR', v_fingerprint, v_hmr_id, v_result);
  insert into pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, action)
    values(v_uid, v_hmr_id, 'CREATE_PERSONAL_HMR');
  return v_result;
end;
$$;

create function public.pharmassist_create_personal_hmr(payload jsonb, request_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pharmassist_private.create_personal_hmr(payload, request_id); $$;

create function pharmassist_private.reserve_personal_document(
  p_hmr_id uuid, p_kind text, p_file_name text, p_mime_type text, p_size_bytes bigint, p_request_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid; v_name text; v_extension text; v_fingerprint bytea;
  v_receipt pharmassist_private.pa_personal_command_receipts;
  v_id uuid; v_path text; v_expires timestamptz; v_result jsonb;
begin
  v_uid := pharmassist_private.lock_personal_account();
  if p_hmr_id is null or p_request_id is null or p_kind is null or p_kind not in ('referral', 'consent', 'report', 'other')
    or p_file_name is null or p_mime_type is null or p_size_bytes is null
    or p_size_bytes not between 1 and 20971520 then
    perform pharmassist_private.fail('VALIDATION', 'Choose an HMR folder, document category and a file between 1 byte and 20 MiB.');
  end if;
  v_name := pg_catalog.btrim(p_file_name);
  if pg_catalog.char_length(v_name) not between 1 and 180 or v_name ~ '[[:cntrl:]/\\]' or v_name in ('.', '..') then
    perform pharmassist_private.fail('VALIDATION', 'Use a file name of at most 180 characters without path separators or control characters.');
  end if;
  v_extension := case
    when p_mime_type = 'application/pdf' and pg_catalog.lower(v_name) ~ '\.pdf$' then '.pdf'
    when p_mime_type = 'image/jpeg' and pg_catalog.lower(v_name) ~ '\.jpe?g$' then '.jpg'
    when p_mime_type = 'image/png' and pg_catalog.lower(v_name) ~ '\.png$' then '.png'
    when p_mime_type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      and pg_catalog.lower(v_name) ~ '\.docx$' then '.docx'
    else null end;
  if v_extension is null then
    perform pharmassist_private.fail('VALIDATION', 'Only PDF, JPEG, PNG and DOCX files with a matching content type are accepted.');
  end if;
  if not exists (select 1 from public.pa_personal_hmrs as h where h.id = p_hmr_id and h.owner_id = v_uid) then
    perform pharmassist_private.fail('NOT_FOUND', 'The HMR folder is unavailable.');
  end if;
  v_fingerprint := pg_catalog.sha256(pg_catalog.convert_to(pg_catalog.jsonb_build_object(
    'action', 'RESERVE_PERSONAL_DOCUMENT', 'hmrId', p_hmr_id, 'kind', p_kind,
    'fileName', p_file_name, 'mimeType', p_mime_type, 'sizeBytes', p_size_bytes)::text, 'UTF8'));
  select r.* into v_receipt from pharmassist_private.pa_personal_command_receipts as r
    where r.owner_id = v_uid and r.request_id = p_request_id;
  if found then
    if v_receipt.request_fingerprint is distinct from v_fingerprint then
      perform pharmassist_private.fail('IDEMPOTENCY_CONFLICT', 'This request ID was already used for a different action.');
    end if;
    return v_receipt.result;
  end if;
  v_id := pg_catalog.gen_random_uuid();
  v_path := v_uid::text || '/' || p_hmr_id::text || '/' || v_id::text || v_extension;
  v_expires := pg_catalog.now() + interval '1 hour';
  insert into public.pa_personal_documents(id, owner_id, hmr_id, kind, file_name, mime_type, size_bytes, path, expires_at)
    values(v_id, v_uid, p_hmr_id, p_kind, v_name, p_mime_type, p_size_bytes, v_path, v_expires);
  v_result := pg_catalog.jsonb_build_object('documentId', v_id, 'bucket', 'pharmassist-hmr-documents', 'path', v_path, 'expiresAt', v_expires);
  insert into pharmassist_private.pa_personal_command_receipts(owner_id, request_id, action, request_fingerprint, hmr_id, document_id, result)
    values(v_uid, p_request_id, 'RESERVE_PERSONAL_DOCUMENT', v_fingerprint, p_hmr_id, v_id, v_result);
  insert into pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, document_id, action, details)
    values(v_uid, p_hmr_id, v_id, 'RESERVE_PERSONAL_DOCUMENT', pg_catalog.jsonb_build_object('status', 'reserved', 'kind', p_kind));
  return v_result;
end;
$$;

create function public.pharmassist_reserve_personal_document(
  hmr_id uuid, kind text, file_name text, mime_type text, size_bytes bigint, request_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pharmassist_private.reserve_personal_document(hmr_id, kind, file_name, mime_type, size_bytes, request_id); $$;

create function pharmassist_private.finalize_personal_document(p_document_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid; v_document public.pa_personal_documents; v_object storage.objects;
  v_size bigint; v_mime text; v_valid boolean;
begin
  v_uid := pharmassist_private.lock_personal_account();
  select d.* into v_document from public.pa_personal_documents as d
    where d.id = p_document_id and d.owner_id = v_uid for update;
  if not found then perform pharmassist_private.fail('NOT_FOUND', 'The document is unavailable.'); end if;
  if v_document.status = 'abandoned' then
    perform pharmassist_private.fail('INVALID_STATE', 'This upload was abandoned. Reserve a new upload to continue.');
  end if;
  if v_document.status in ('ready', 'rejected') then
    return pg_catalog.jsonb_build_object('documentId', v_document.id, 'status', v_document.status,
      'sizeBytes', v_document.actual_size_bytes, 'mimeType', v_document.actual_mime_type,
      'rejectionCode', v_document.rejection_code);
  end if;
  -- Read Storage metadata only. Do not insert, update, or delete storage.objects.
  -- No expiry check here: an uploaded file can be finalized after a lost reply.
  select o.* into v_object from storage.objects as o
    where o.bucket_id = v_document.bucket_id and o.name = v_document.path
      and o.archived_at is null and coalesce(o.is_delete_marker, false) = false
    order by o.created_at desc, o.id limit 1 for share;
  if not found then
    perform pharmassist_private.fail('UPLOAD_NOT_FOUND', 'The file has not finished uploading.');
  end if;
  -- Server-generated metadata is checked defensively without unsafe casts.
  -- MIME and length checks do not constitute byte inspection or malware scanning.
  if (v_object.metadata ->> 'size') ~ '^[0-9]{1,8}$' then
    v_size := (v_object.metadata ->> 'size')::bigint;
  end if;
  v_mime := v_object.metadata ->> 'mimetype';
  v_valid := v_object.owner_id = v_uid::text
    and v_size between 1 and 20971520 and v_size = v_document.size_bytes
    and v_mime = v_document.mime_type;
  if v_valid is not true then
    update public.pa_personal_documents as d set status = 'rejected', rejection_code = 'INVALID_UPLOAD'
      where d.id = v_document.id;
    insert into pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, document_id, action, details)
      values(v_uid, v_document.hmr_id, v_document.id, 'REJECT_PERSONAL_DOCUMENT',
        pg_catalog.jsonb_build_object('status', 'rejected', 'rejectionCode', 'INVALID_UPLOAD'));
    return pg_catalog.jsonb_build_object('documentId', v_document.id, 'status', 'rejected',
      'sizeBytes', null, 'mimeType', null, 'rejectionCode', 'INVALID_UPLOAD');
  end if;
  update public.pa_personal_documents as d set status = 'ready', storage_object_id = v_object.id,
    storage_version = v_object.version, actual_size_bytes = v_size, actual_mime_type = v_mime,
    finalized_at = pg_catalog.now() where d.id = v_document.id;
  insert into pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, document_id, action, details)
    values(v_uid, v_document.hmr_id, v_document.id, 'FINALIZE_PERSONAL_DOCUMENT', pg_catalog.jsonb_build_object('status', 'ready'));
  return pg_catalog.jsonb_build_object('documentId', v_document.id, 'status', 'ready',
    'sizeBytes', v_size, 'mimeType', v_mime, 'rejectionCode', null);
end;
$$;

create function public.pharmassist_finalize_personal_document(document_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pharmassist_private.finalize_personal_document(document_id); $$;

create function pharmassist_private.abandon_personal_upload(p_document_id uuid)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid; v_document public.pa_personal_documents;
begin
  v_uid := pharmassist_private.lock_personal_account();
  select d.* into v_document from public.pa_personal_documents as d
    where d.id = p_document_id and d.owner_id = v_uid for update;
  if not found then perform pharmassist_private.fail('NOT_FOUND', 'The document is unavailable.'); end if;
  if v_document.status = 'ready' then
    perform pharmassist_private.fail('INVALID_STATE', 'Saved documents cannot be deleted in this workspace.');
  end if;
  if v_document.status <> 'abandoned' then
    update public.pa_personal_documents as d set status = 'abandoned', abandoned_at = pg_catalog.now()
      where d.id = v_document.id;
    insert into pharmassist_private.pa_personal_audit_events(owner_id, hmr_id, document_id, action, details)
      values(v_uid, v_document.hmr_id, v_document.id, 'ABANDON_PERSONAL_UPLOAD', pg_catalog.jsonb_build_object('status', 'abandoned'));
  end if;
  return pg_catalog.jsonb_build_object('documentId', v_document.id, 'bucket', v_document.bucket_id,
    'path', v_document.path, 'status', 'abandoned');
end;
$$;

create function public.pharmassist_abandon_personal_upload(document_id uuid)
returns jsonb language sql security invoker set search_path = ''
as $$ select pharmassist_private.abandon_personal_upload(document_id); $$;

-- SQL bucket creation is supported by the Storage API documentation. The
-- existing empty Storage catalog was inspected before preparing this migration.
-- No files or pharmacist accounts are seeded.
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('pharmassist-hmr-documents', 'pharmassist-hmr-documents', false, 20971520,
  array['application/pdf', 'image/jpeg', 'image/png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document']);

create function pharmassist_private.can_upload_personal_object(p_bucket text, p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.pa_personal_documents as d
    where d.owner_id = (select pharmassist_private.personal_account_id())
      and d.bucket_id = p_bucket and d.path = p_path
      and d.status = 'reserved' and d.expires_at > pg_catalog.now());
$$;

create function pharmassist_private.can_read_personal_object(p_bucket text, p_path text, p_object_id uuid, p_version text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.pa_personal_documents as d
    where d.owner_id = (select pharmassist_private.personal_account_id())
      and d.bucket_id = p_bucket and d.path = p_path and d.status = 'ready'
      and d.storage_object_id = p_object_id and d.storage_version is not distinct from p_version);
$$;

create function pharmassist_private.can_delete_personal_object(p_bucket text, p_path text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.pa_personal_documents as d
    where d.owner_id = (select pharmassist_private.personal_account_id())
      and d.bucket_id = p_bucket and d.path = p_path and d.status in ('rejected', 'abandoned'));
$$;

-- Exact operation allowlists prevent a SELECT permission from also granting
-- signed URLs or listing. Files are downloaded with the user's live JWT.
-- Official operation identifiers are defined in supabase/storage operations.ts.
-- Standard authenticated upload only; no signed upload, upsert, move, copy,
-- multipart route, or Storage UPDATE policy is provided.
create policy pa_personal_storage_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pharmassist-hmr-documents'
    and storage.allow_only_operation('object.upload')
    and archived_at is null and coalesce(is_delete_marker, false) = false
    and owner_id = (select pharmassist_private.personal_account_id())::text
    and pharmassist_private.can_upload_personal_object(bucket_id, name)
  );

create policy pa_personal_storage_select on storage.objects for select to authenticated
  using (
    bucket_id = 'pharmassist-hmr-documents'
    and archived_at is null and coalesce(is_delete_marker, false) = false
    and owner_id = (select pharmassist_private.personal_account_id())::text
    and (
      (storage.allow_any_operation(array['object.get_authenticated', 'object.get_authenticated_info'])
        and pharmassist_private.can_read_personal_object(bucket_id, name, id, version))
      or (storage.allow_any_operation(array['object.delete', 'object.delete_many'])
        and pharmassist_private.can_delete_personal_object(bucket_id, name))
    )
  );

create policy pa_personal_storage_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'pharmassist-hmr-documents'
    and storage.allow_any_operation(array['object.delete', 'object.delete_many'])
    and archived_at is null and coalesce(is_delete_marker, false) = false
    and owner_id = (select pharmassist_private.personal_account_id())::text
    and pharmassist_private.can_delete_personal_object(bucket_id, name)
  );

-- Restrict only the new application objects. Do not revoke platform grants on
-- auth/storage tables or change any shared-workflow table/function/policy.
revoke all on table public.pa_personal_accounts, public.pa_personal_hmrs, public.pa_personal_documents
  from public, anon, authenticated;
grant select on table public.pa_personal_accounts, public.pa_personal_hmrs, public.pa_personal_documents to authenticated;
revoke all on sequence public.pa_personal_hmrs_reference_number_seq from public, anon, authenticated;
revoke all on table pharmassist_private.pa_personal_command_receipts, pharmassist_private.pa_personal_audit_events
  from public, anon, authenticated;

revoke all on function
  pharmassist_private.personal_user_id(), pharmassist_private.personal_account_id(),
  pharmassist_private.lock_personal_account(), pharmassist_private.personal_account_summary(),
  pharmassist_private.open_personal_account(), pharmassist_private.create_personal_hmr(jsonb, uuid),
  pharmassist_private.reserve_personal_document(uuid, text, text, text, bigint, uuid),
  pharmassist_private.finalize_personal_document(uuid), pharmassist_private.abandon_personal_upload(uuid),
  pharmassist_private.can_upload_personal_object(text, text), pharmassist_private.can_read_personal_object(text, text, uuid, text),
  pharmassist_private.can_delete_personal_object(text, text)
  from public, anon, authenticated;
grant execute on function
  pharmassist_private.personal_user_id(), pharmassist_private.personal_account_id(),
  pharmassist_private.personal_account_summary(), pharmassist_private.open_personal_account(),
  pharmassist_private.create_personal_hmr(jsonb, uuid),
  pharmassist_private.reserve_personal_document(uuid, text, text, text, bigint, uuid),
  pharmassist_private.finalize_personal_document(uuid), pharmassist_private.abandon_personal_upload(uuid),
  pharmassist_private.can_upload_personal_object(text, text), pharmassist_private.can_read_personal_object(text, text, uuid, text),
  pharmassist_private.can_delete_personal_object(text, text)
  to authenticated;

revoke all on function public.pharmassist_open_personal_account(), public.pharmassist_personal_workspace(),
  public.pharmassist_create_personal_hmr(jsonb, uuid),
  public.pharmassist_reserve_personal_document(uuid, text, text, text, bigint, uuid),
  public.pharmassist_finalize_personal_document(uuid), public.pharmassist_abandon_personal_upload(uuid)
  from public, anon, authenticated;
grant execute on function public.pharmassist_open_personal_account(), public.pharmassist_personal_workspace(),
  public.pharmassist_create_personal_hmr(jsonb, uuid),
  public.pharmassist_reserve_personal_document(uuid, text, text, text, bigint, uuid),
  public.pharmassist_finalize_personal_document(uuid), public.pharmassist_abandon_personal_upload(uuid)
  to authenticated;

comment on table public.pa_personal_accounts is
  'Owner-only development file account. Does not grant a shared organization membership or verify professional credentials. status is operator-managed.';
comment on table public.pa_personal_hmrs is
  'SYNTHETIC TEST-labelled personal HMR folders. No access through shared administrator/clinic/pharmacist roles.';
comment on table public.pa_personal_documents is
  'Immutable-path upload reservations and finalized metadata. Ready means owner/MIME/byte-length metadata matched, not malware scanning or clinical approval. Bytes live in private Storage.';
comment on table pharmassist_private.pa_personal_command_receipts is
  'Owner-bound SHA-256 idempotency receipts; immutable through application roles. No patient labels or filenames are retained.';
comment on table pharmassist_private.pa_personal_audit_events is
  'Append-only through application privileges, with server owner/time/action. No file names, contents or patient labels; trusted operators can clean exact synthetic fixtures.';

notify pgrst, 'reload schema';
commit;
