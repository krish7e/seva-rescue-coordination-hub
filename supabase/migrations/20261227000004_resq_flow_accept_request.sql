-- ============================================================================
-- SEVA / ResQ-Flow shared backend - command-centre acceptance workflow
--
-- Accepting a citizen request is persisted explicitly on the request row
-- (accepted_at / accepted_by), moves it out of the received queue, records a
-- citizen-visible acknowledgement update, and is idempotent if retried.
-- ============================================================================

alter table public.requests
  add column if not exists accepted_at timestamptz,
  add column if not exists accepted_by uuid references auth.users (id) on delete set null;

create index if not exists requests_accepted_idx on public.requests (accepted_at desc);

create or replace function public.resq_flow_accept_request(
  p_request_id uuid,
  p_operational_priority text default null
)
returns public.requests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.requests%rowtype;
  v_priority public.request_priority;
begin
  if not public.resq_flow_is_command_officer() then
    raise exception 'Officer or admin role required' using errcode = '42501';
  end if;

  if p_operational_priority is not null
     and p_operational_priority not in ('critical', 'high', 'medium', 'low') then
    raise exception 'Invalid operational priority' using errcode = '22023';
  end if;

  select * into v_row
  from public.requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Request not found' using errcode = 'P0002';
  end if;

  -- Default triage priority: explicit value, then existing priority, then the
  -- citizen's reported severity (when it is a valid priority).
  if p_operational_priority is not null then
    v_priority := p_operational_priority::public.request_priority;
  elsif v_row.operational_priority is not null then
    v_priority := v_row.operational_priority;
  elsif v_row.reported_severity in ('critical', 'high', 'medium', 'low') then
    v_priority := (v_row.reported_severity::text)::public.request_priority;
  else
    v_priority := null;
  end if;

  if v_row.accepted_at is null then
    update public.requests
    set accepted_at = now(),
        accepted_by = auth.uid(),
        status = case
          when status = 'received' then 'verified'::public.request_status
          else status
        end,
        verification = case
          when verification = 'pending' then 'verified'::public.request_verification
          else verification
        end,
        operational_priority = v_priority,
        updated_at = now()
    where id = p_request_id
    returning * into v_row;

    insert into public.request_updates (request_id, author_id, message, citizen_visible)
    values (
      p_request_id,
      auth.uid(),
      'Your request has been accepted by the command centre and is queued for response.',
      true
    );
  elsif p_operational_priority is not null
        and v_row.operational_priority is distinct from v_priority then
    update public.requests
    set operational_priority = v_priority,
        updated_at = now()
    where id = p_request_id
    returning * into v_row;
  end if;

  return v_row;
end;
$$;

revoke all on function public.resq_flow_accept_request(uuid, text) from public, anon;
grant execute on function public.resq_flow_accept_request(uuid, text) to authenticated, service_role;
