-- ============================================================================
-- SEVA / ResQ-Flow shared backend - RPC functions
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Citizen SOS submission (idempotent on reporter_id + p_submission_id)
-- Returns the request UUID.
-- Matches the payload sent by resq-flow-app/src/routes/report.tsx
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_submit_request(
  p_details text,
  p_categories text[],
  p_severity text,
  p_people integer,
  p_life_threatening boolean,
  p_latitude double precision,
  p_longitude double precision,
  p_landmark text,
  p_anonymous boolean,
  p_name text,
  p_phone text,
  p_missing jsonb,
  p_submission_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing_id uuid;
  v_new_id uuid;
  v_categories public.request_category[];
  v_severity public.request_severity;
  v_details text := btrim(coalesce(p_details, ''));
  v_landmark text := btrim(coalesce(p_landmark, ''));
  v_anonymous boolean := coalesce(p_anonymous, false);
  v_missing jsonb := nullif(coalesce(p_missing, 'null'::jsonb), 'null'::jsonb);
begin
  if v_uid is null then
    raise exception 'Authentication required to submit a report' using errcode = '42501';
  end if;

  if p_submission_id is null then
    raise exception 'Submission id is required' using errcode = '22023';
  end if;

  if char_length(v_details) < 10 or char_length(v_details) > 4000 then
    raise exception 'Details must be between 10 and 4000 characters' using errcode = '22023';
  end if;

  if p_categories is null or cardinality(p_categories) < 1 or cardinality(p_categories) > 8 then
    raise exception 'At least one valid category is required' using errcode = '22023';
  end if;

  if exists (
    select 1
    from unnest(p_categories) as c
    where c not in (
      'rescue', 'medical', 'food', 'shelter', 'water_sanitation', 'utilities', 'missing_person', 'other'
    )
  ) then
    raise exception 'Invalid category' using errcode = '22023';
  end if;
  v_categories := p_categories::public.request_category[];

  if p_severity is null or p_severity not in ('critical', 'high', 'medium', 'low', 'unknown') then
    raise exception 'Invalid severity' using errcode = '22023';
  end if;
  v_severity := p_severity::public.request_severity;

  if p_people is null or p_people < 1 or p_people > 10000 then
    raise exception 'People affected must be between 1 and 10000' using errcode = '22023';
  end if;

  if p_latitude is null or p_latitude < -90 or p_latitude > 90
     or p_longitude is null or p_longitude < -180 or p_longitude > 180 then
    raise exception 'Valid latitude and longitude are required' using errcode = '22023';
  end if;

  if char_length(v_landmark) < 1 or char_length(v_landmark) > 300 then
    raise exception 'Landmark or area name is required' using errcode = '22023';
  end if;

  if not v_anonymous
     and p_phone is not null
     and btrim(p_phone) <> ''
     and btrim(p_phone) !~ '^[0-9+\s-]{7,15}$' then
    raise exception 'Invalid phone number' using errcode = '22023';
  end if;

  if 'missing_person' = any(p_categories) then
    if v_missing is null or jsonb_typeof(v_missing) <> 'object' then
      raise exception 'Missing person details are required' using errcode = '22023';
    end if;
    if coalesce(btrim(v_missing ->> 'description'), '') = '' then
      raise exception 'Missing person name or description is required' using errcode = '22023';
    end if;
    if coalesce(v_missing ->> 'last_seen_at', '') = '' then
      raise exception 'Last seen time is required for a missing person report' using errcode = '22023';
    end if;
    begin
      perform (v_missing ->> 'last_seen_at')::timestamptz;
    exception when others then
      raise exception 'Invalid last_seen_at timestamp' using errcode = '22023';
    end;
  else
    v_missing := null;
  end if;

  -- Idempotency: a retried submission returns the already-created request.
  select r.id into v_existing_id
  from public.requests r
  where r.reporter_id = v_uid
    and r.submission_id = p_submission_id;
  if v_existing_id is not null then
    return v_existing_id;
  end if;

  insert into public.requests (
    submission_id, reporter_id, details, categories, reported_severity,
    life_threatening, people_affected, latitude, longitude, landmark,
    is_anonymous, contact_name, contact_phone, missing_person
  )
  values (
    p_submission_id,
    v_uid,
    v_details,
    v_categories,
    v_severity,
    coalesce(p_life_threatening, false),
    p_people,
    p_latitude,
    p_longitude,
    v_landmark,
    v_anonymous,
    case when v_anonymous then null else nullif(btrim(coalesce(p_name, '')), '') end,
    case when v_anonymous then null else nullif(btrim(coalesce(p_phone, '')), '') end,
    v_missing
  )
  on conflict (reporter_id, submission_id) do nothing
  returning id into v_new_id;

  if v_new_id is null then
    select r.id into v_existing_id
    from public.requests r
    where r.reporter_id = v_uid
      and r.submission_id = p_submission_id;
    return v_existing_id;
  end if;

  return v_new_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reserve a private storage object path for a request's photo evidence.
-- Called before uploading to the `resq-flow-evidence` bucket.
-- Returns e.g. "<request-uuid>/<random-uuid>.png"
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_reserve_attachment(
  p_request_id uuid,
  p_extension text
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_ext text := lower(btrim(coalesce(p_extension, '')));
  v_path text;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  if p_request_id is null or not exists (
    select 1 from public.requests r
    where r.id = p_request_id and r.reporter_id = v_uid
  ) then
    raise exception 'Request not found or not owned by current user' using errcode = '42501';
  end if;

  if v_ext not in ('jpg', 'jpeg', 'png', 'webp') then
    raise exception 'Unsupported image extension' using errcode = '22023';
  end if;

  v_path := p_request_id::text || '/' || gen_random_uuid()::text || '.' || v_ext;

  insert into public.request_attachments (request_id, storage_path, mime_type)
  values (
    p_request_id,
    v_path,
    case v_ext
      when 'png' then 'image/png'
      when 'webp' then 'image/webp'
      else 'image/jpeg'
    end
  );

  return v_path;
end;
$$;

-- ---------------------------------------------------------------------------
-- Command centre: update status / verification / operational priority.
-- Null means "leave unchanged". p_priority_cleared resets priority to null.
-- Only active officers or admins may call this.
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_update_request(
  p_request_id uuid,
  p_status text default null,
  p_verification text default null,
  p_operational_priority text default null,
  p_priority_cleared boolean default false
)
returns public.requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.requests%rowtype;
begin
  if not public.resq_flow_is_command_officer() then
    raise exception 'Officer or admin role required' using errcode = '42501';
  end if;

  select * into v_row
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  if p_status is not null then
    if p_status not in ('received', 'verified', 'assigned', 'en_route', 'rescued', 'handover', 'closed') then
      raise exception 'Invalid status' using errcode = '22023';
    end if;
    v_row.status := p_status::public.request_status;
    if p_status in ('verified', 'assigned', 'en_route', 'rescued', 'handover')
       and v_row.verification = 'pending' then
      v_row.verification := 'verified';
    end if;
  end if;

  if p_verification is not null then
    if p_verification not in ('pending', 'verified', 'rejected') then
      raise exception 'Invalid verification' using errcode = '22023';
    end if;
    v_row.verification := p_verification::public.request_verification;
  end if;

  if coalesce(p_priority_cleared, false) then
    v_row.operational_priority := null;
  elsif p_operational_priority is not null then
    if p_operational_priority not in ('critical', 'high', 'medium', 'low') then
      raise exception 'Invalid operational priority' using errcode = '22023';
    end if;
    v_row.operational_priority := p_operational_priority::public.request_priority;
  end if;

  update public.requests
  set status = v_row.status,
      verification = v_row.verification,
      operational_priority = v_row.operational_priority,
      updated_at = now()
  where id = p_request_id
  returning * into v_row;

  return v_row;
end;
$$;

-- ---------------------------------------------------------------------------
-- Command centre: post an update on a request (visible to the citizen when
-- p_citizen_visible is true).
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_add_request_update(
  p_request_id uuid,
  p_message text,
  p_citizen_visible boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_msg text := btrim(coalesce(p_message, ''));
begin
  if not public.resq_flow_is_command_officer() then
    raise exception 'Officer or admin role required' using errcode = '42501';
  end if;

  if char_length(v_msg) < 1 or char_length(v_msg) > 2000 then
    raise exception 'Update message must be between 1 and 2000 characters' using errcode = '22023';
  end if;

  if not exists (select 1 from public.requests r where r.id = p_request_id) then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  insert into public.request_updates (request_id, author_id, message, citizen_visible)
  values (p_request_id, auth.uid(), v_msg, coalesce(p_citizen_visible, true))
  returning id into v_id;

  return v_id;
end;
$$;
