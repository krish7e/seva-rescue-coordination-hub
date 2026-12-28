-- ============================================================================
-- SEVA / ResQ-Flow shared backend - grants, RLS, storage, realtime
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Function privileges (do not rely on PUBLIC execute defaults)
-- ---------------------------------------------------------------------------
revoke all on function public.resq_flow_set_updated_at() from public, anon, authenticated;
revoke all on function public.resq_flow_handle_new_user() from public, anon, authenticated;

revoke all on function public.resq_flow_has_active_role(public.app_role[]) from public, anon;
revoke all on function public.resq_flow_is_command_officer() from public, anon;
revoke all on function public.resq_flow_is_admin() from public, anon;
revoke all on function public.resq_flow_current_app_role() from public, anon;
revoke all on function public.resq_flow_owns_request(uuid) from public, anon;
revoke all on function public.resq_flow_submit_request(
  text, text[], text, integer, boolean, double precision, double precision,
  text, boolean, text, text, jsonb, uuid
) from public, anon;
revoke all on function public.resq_flow_reserve_attachment(uuid, text) from public, anon;
revoke all on function public.resq_flow_update_request(uuid, text, text, text, boolean) from public, anon;
revoke all on function public.resq_flow_add_request_update(uuid, text, boolean) from public, anon;

grant execute on function public.resq_flow_has_active_role(public.app_role[]) to authenticated, service_role;
grant execute on function public.resq_flow_is_command_officer() to authenticated, service_role;
grant execute on function public.resq_flow_is_admin() to authenticated, service_role;
grant execute on function public.resq_flow_current_app_role() to authenticated, service_role;
grant execute on function public.resq_flow_owns_request(uuid) to authenticated, service_role;
grant execute on function public.resq_flow_submit_request(
  text, text[], text, integer, boolean, double precision, double precision,
  text, boolean, text, text, jsonb, uuid
) to authenticated, service_role;
grant execute on function public.resq_flow_reserve_attachment(uuid, text) to authenticated, service_role;
grant execute on function public.resq_flow_update_request(uuid, text, text, text, boolean) to authenticated, service_role;
grant execute on function public.resq_flow_add_request_update(uuid, text, boolean) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Table / sequence privileges (enforced together with RLS)
-- ---------------------------------------------------------------------------
revoke all on table public.profiles from anon, authenticated;
revoke all on table public.user_roles from anon, authenticated;
revoke all on table public.requests from anon, authenticated;
revoke all on table public.request_updates from anon, authenticated;
revoke all on table public.request_attachments from anon, authenticated;

grant select on table public.profiles to authenticated;
grant select on table public.user_roles to authenticated;
grant select on table public.requests to authenticated;
grant select on table public.request_updates to authenticated;
grant select on table public.request_attachments to authenticated;
grant update (display_name, phone) on table public.profiles to authenticated;

grant select, insert, update, delete on table public.profiles to service_role;
grant select, insert, update, delete on table public.user_roles to service_role;
grant select, insert, update, delete on table public.requests to service_role;
grant select, insert, update, delete on table public.request_updates to service_role;
grant select, insert, update, delete on table public.request_attachments to service_role;

revoke all on sequence public.request_tracking_seq from anon;
grant usage, select on sequence public.request_tracking_seq to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.requests enable row level security;
alter table public.request_updates enable row level security;
alter table public.request_attachments enable row level security;

-- Profiles: own row (or command officer); users may only update own name/phone.
drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.resq_flow_is_command_officer());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update to authenticated
  using (id = auth.uid())
  with check (id = auth.uid());

-- Roles: read own roles; admins may read all. Writes are service-role/SQL only.
drop policy if exists user_roles_select on public.user_roles;
create policy user_roles_select on public.user_roles
  for select to authenticated
  using (user_id = auth.uid() or public.resq_flow_is_admin());

-- Requests: citizens read only their own; officers/admins read all.
-- Inserts/updates happen only through the security-definer RPCs below.
drop policy if exists requests_select on public.requests;
create policy requests_select on public.requests
  for select to authenticated
  using (reporter_id = auth.uid() or public.resq_flow_is_command_officer());

-- Request updates: owners see citizen-visible updates; command sees all.
drop policy if exists request_updates_select on public.request_updates;
create policy request_updates_select on public.request_updates
  for select to authenticated
  using (
    public.resq_flow_is_command_officer()
    or (citizen_visible and public.resq_flow_owns_request(request_id))
  );

-- Attachments metadata: owners see their own; command sees all.
drop policy if exists request_attachments_select on public.request_attachments;
create policy request_attachments_select on public.request_attachments
  for select to authenticated
  using (public.resq_flow_owns_request(request_id) or public.resq_flow_is_command_officer());

-- ---------------------------------------------------------------------------
-- Private evidence bucket + object policies
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'resq-flow-evidence',
  'resq-flow-evidence',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "resq evidence upload own reserved" on storage.objects;
create policy "resq evidence upload own reserved"
  on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'resq-flow-evidence'
    and exists (
      select 1
      from public.request_attachments ra
      join public.requests r on r.id = ra.request_id
      where ra.storage_path = storage.objects.name
        and r.reporter_id = auth.uid()
    )
  );

drop policy if exists "resq evidence read own or command" on storage.objects;
create policy "resq evidence read own or command"
  on storage.objects
  for select to authenticated
  using (
    bucket_id = 'resq-flow-evidence'
    and exists (
      select 1
      from public.request_attachments ra
      join public.requests r on r.id = ra.request_id
      where ra.storage_path = storage.objects.name
        and (r.reporter_id = auth.uid() or public.resq_flow_is_command_officer())
    )
  );

-- ---------------------------------------------------------------------------
-- Realtime for live command-centre queue and citizen tracking
-- ---------------------------------------------------------------------------
alter table public.requests replica identity full;
alter table public.request_updates replica identity full;

do $$
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.requests;
exception
  when duplicate_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.request_updates;
exception
  when duplicate_object then null;
end;
$$;
