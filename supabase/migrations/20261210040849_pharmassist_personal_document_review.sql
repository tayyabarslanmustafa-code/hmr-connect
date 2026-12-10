-- Pharmassist v0.8: explicit owner review of a saved personal document.
-- Uploaded/ready and reviewed remain separate states. Existing documents start
-- unreviewed. Viewing a file cannot call this setter implicitly.
-- No Storage bytes, object paths, file status or existing RLS policies change.

begin;

alter table public.pa_personal_documents
  add column reviewed_at timestamptz,
  add column review_version integer not null default 0,
  add constraint pa_personal_documents_review_version_check
    check (review_version >= 0),
  add constraint pa_personal_documents_review_ready_check
    check (
      (status = 'ready' or (reviewed_at is null and review_version = 0))
      and (reviewed_at is null or review_version > 0)
    );

alter table pharmassist_private.pa_personal_audit_events
  drop constraint pa_personal_audit_events_action_check,
  add constraint pa_personal_audit_events_action_check check (action in (
    'OPEN_PERSONAL_ACCOUNT', 'CREATE_PERSONAL_HMR', 'RESERVE_PERSONAL_DOCUMENT',
    'FINALIZE_PERSONAL_DOCUMENT', 'REJECT_PERSONAL_DOCUMENT', 'ABANDON_PERSONAL_UPLOAD',
    'SET_PERSONAL_DOCUMENT_REVIEW'
  ));

create function pharmassist_private.set_personal_document_review(
  p_document_id uuid, p_reviewed boolean, p_expected_version integer)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid;
  v_document public.pa_personal_documents;
  v_reviewed_at timestamptz;
  v_review_version integer;
  v_changed_at timestamptz;
begin
  -- This helper verifies the actual user and live auth.sessions row, then locks
  -- the active personal account. Editable JWT/profile metadata grants nothing.
  v_uid := pharmassist_private.lock_personal_account();
  if p_document_id is null or p_reviewed is null
    or p_expected_version is null or p_expected_version < 0 then
    perform pharmassist_private.fail('VALIDATION', 'A document, review choice and current review version are required.');
  end if;

  select d.* into v_document
    from public.pa_personal_documents as d
    where d.id = p_document_id and d.owner_id = v_uid
    for update;
  if not found then
    perform pharmassist_private.fail('NOT_FOUND', 'The document is unavailable.');
  end if;
  if v_document.status <> 'ready' then
    perform pharmassist_private.fail('INVALID_STATE', 'Only a saved document can be marked reviewed.');
  end if;
  -- Check the version even when the desired state matches. A retry whose
  -- outcome was unknown must refresh; it cannot overwrite a later decision.
  if v_document.review_version <> p_expected_version then
    perform pharmassist_private.fail('VERSION_CONFLICT', 'This review status changed. Refresh the folder and try again.');
  end if;

  v_reviewed_at := v_document.reviewed_at;
  v_review_version := v_document.review_version;
  if (v_document.reviewed_at is not null) is distinct from p_reviewed then
    v_changed_at := pg_catalog.clock_timestamp();
    v_reviewed_at := case when p_reviewed then v_changed_at else null end;
    v_review_version := v_document.review_version + 1;

    update public.pa_personal_documents as d
      set reviewed_at = v_reviewed_at, review_version = v_review_version
      where d.id = v_document.id and d.owner_id = v_uid;

    insert into pharmassist_private.pa_personal_audit_events(
      owner_id, hmr_id, document_id, action, happened_at, details)
    values (
      v_uid, v_document.hmr_id, v_document.id, 'SET_PERSONAL_DOCUMENT_REVIEW', v_changed_at,
      pg_catalog.jsonb_build_object(
        'reviewed', p_reviewed,
        'previousReviewedAt', v_document.reviewed_at,
        'reviewedAt', v_reviewed_at,
        'previousReviewVersion', v_document.review_version,
        'reviewVersion', v_review_version
      )
    );
  end if;

  return pg_catalog.jsonb_build_object(
    'documentId', v_document.id,
    'reviewedAt', v_reviewed_at,
    'reviewVersion', v_review_version
  );
end;
$$;

create function public.pharmassist_set_personal_document_review(
  document_id uuid, reviewed boolean, expected_version integer)
returns jsonb language sql security invoker set search_path = ''
as $$
  select pharmassist_private.set_personal_document_review(document_id, reviewed, expected_version);
$$;

-- Keep the existing invoker/RLS read path and response fields. The two new
-- fields describe a manual review decision, never an inferred upload result.
create or replace function public.pharmassist_personal_workspace()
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
      'abandonedAt', d.abandoned_at, 'rejectionCode', d.rejection_code,
      'reviewedAt', d.reviewed_at, 'reviewVersion', d.review_version
    ) order by d.created_at desc, d.id) from public.pa_personal_documents as d
      where d.owner_id = v_owner), '[]'::jsonb)
  );
end;
$$;

-- Invoker wrappers require this narrow helper grant. The helper lives in the
-- unexposed schema and independently enforces owner/session/account checks.
revoke all on function pharmassist_private.set_personal_document_review(uuid, boolean, integer)
  from public, anon, authenticated;
grant execute on function pharmassist_private.set_personal_document_review(uuid, boolean, integer)
  to authenticated;
revoke all on function public.pharmassist_set_personal_document_review(uuid, boolean, integer)
  from public, anon, authenticated;
grant execute on function public.pharmassist_set_personal_document_review(uuid, boolean, integer)
  to authenticated;

comment on column public.pa_personal_documents.reviewed_at is
  'Server time of the owner''s current explicit reviewed choice; null means unreviewed. Does not attest to document validity or clinical approval.';
comment on column public.pa_personal_documents.review_version is
  'Optimistic concurrency counter for explicit review changes only. Matching-version no-ops retain the counter and create no audit event.';
comment on function public.pharmassist_set_personal_document_review(uuid, boolean, integer) is
  'Owner-only explicit reviewed/unreviewed setter for ready personal documents; requires current review_version and a verified live session.';

notify pgrst, 'reload schema';
commit;
