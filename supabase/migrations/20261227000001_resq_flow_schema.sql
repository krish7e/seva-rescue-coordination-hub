-- ============================================================================
-- SEVA / ResQ-Flow shared backend - core schema
-- Project: neuwcnnfbwhqonmmybhk (seva-ner-platform)
--
-- Both repos share this single Supabase project:
--   * seva-rescue-coordination-hub  -> command centre (officers / admins)
--   * resq-flow-app                 -> citizen reporting + tracking
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('citizen', 'volunteer', 'manager', 'officer', 'admin');
create type public.request_status as enum ('received', 'verified', 'assigned', 'en_route', 'rescued', 'handover', 'closed');
create type public.request_verification as enum ('pending', 'verified', 'rejected');
create type public.request_severity as enum ('critical', 'high', 'medium', 'low', 'unknown');
create type public.request_priority as enum ('critical', 'high', 'medium', 'low');
create type public.request_category as enum (
  'rescue', 'medical', 'food', 'shelter', 'water_sanitation', 'utilities', 'missing_person', 'other'
);

-- ---------------------------------------------------------------------------
-- Tracking code sequence
-- ---------------------------------------------------------------------------
create sequence public.request_tracking_seq start with 1000 increment by 1;

-- ---------------------------------------------------------------------------
-- Profiles (one row per auth user, created automatically on signup)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  display_name text check (display_name is null or char_length(display_name) <= 80),
  phone text check (phone is null or char_length(phone) <= 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Application roles (a user may hold several rows, e.g. citizen + officer)
-- ---------------------------------------------------------------------------
create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.app_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, role)
);

create index user_roles_user_active_idx on public.user_roles (user_id) where active;

-- ---------------------------------------------------------------------------
-- Emergency requests (single source of truth for citizen SOS reports)
-- ---------------------------------------------------------------------------
create table public.requests (
  id uuid primary key default gen_random_uuid(),
  tracking_code text not null unique default (
    'RESQ-' || to_char(now(), 'YYMMDD') || '-' || lpad(nextval('public.request_tracking_seq')::text, 6, '0')
  ),
  submission_id uuid not null,
  reporter_id uuid not null references auth.users (id) on delete restrict,
  details text not null check (char_length(details) between 10 and 4000),
  categories public.request_category[] not null check (cardinality(categories) between 1 and 8),
  reported_severity public.request_severity not null default 'medium',
  operational_priority public.request_priority,
  status public.request_status not null default 'received',
  verification public.request_verification not null default 'pending',
  life_threatening boolean not null default false,
  people_affected integer not null default 1 check (people_affected between 1 and 10000),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  landmark text not null check (char_length(landmark) between 1 and 300),
  is_anonymous boolean not null default false,
  contact_name text check (contact_name is null or char_length(contact_name) <= 120),
  contact_phone text check (
    contact_phone is null or (char_length(contact_phone) <= 20 and contact_phone ~ '^[0-9+\s-]{7,15}$')
  ),
  missing_person jsonb check (missing_person is null or jsonb_typeof(missing_person) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint requests_reporter_submission_unique unique (reporter_id, submission_id),
  constraint requests_anonymous_contact check (
    not is_anonymous or (contact_name is null and contact_phone is null)
  )
);

create index requests_reporter_created_idx on public.requests (reporter_id, created_at desc);
create index requests_created_idx on public.requests (created_at desc);
create index requests_status_idx on public.requests (status) where status not in ('rescued', 'handover', 'closed');

-- ---------------------------------------------------------------------------
-- Officer / system updates attached to a request
-- ---------------------------------------------------------------------------
create table public.request_updates (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  message text not null check (char_length(message) between 1 and 2000),
  citizen_visible boolean not null default true,
  created_at timestamptz not null default now()
);

create index request_updates_request_created_idx on public.request_updates (request_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Reserved evidence attachments (one row per reserved storage object)
-- ---------------------------------------------------------------------------
create table public.request_attachments (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete cascade,
  storage_path text not null unique,
  mime_type text,
  created_at timestamptz not null default now()
);

create index request_attachments_request_idx on public.request_attachments (request_id);

-- ---------------------------------------------------------------------------
-- updated_at helper
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.resq_flow_set_updated_at();

create trigger user_roles_set_updated_at
  before update on public.user_roles
  for each row execute function public.resq_flow_set_updated_at();

create trigger requests_set_updated_at
  before update on public.requests
  for each row execute function public.resq_flow_set_updated_at();

-- ---------------------------------------------------------------------------
-- Automatically create a profile and default citizen role for every auth user
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1))), '')
  )
  on conflict (id) do nothing;

  insert into public.user_roles (user_id, role, active)
  values (new.id, 'citizen', true)
  on conflict (user_id, role) do nothing;

  return new;
end;
$$;

drop trigger if exists resq_flow_on_auth_user_created on auth.users;
create trigger resq_flow_on_auth_user_created
  after insert on auth.users
  for each row execute function public.resq_flow_handle_new_user();

-- ---------------------------------------------------------------------------
-- Role helpers used by RLS policies (security definer avoids recursion)
-- ---------------------------------------------------------------------------
create or replace function public.resq_flow_has_active_role(p_roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.user_roles ur
    where ur.user_id = auth.uid()
      and ur.active
      and ur.role = any(p_roles)
  );
$$;

create or replace function public.resq_flow_is_command_officer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.resq_flow_has_active_role(array['officer', 'admin']::public.app_role[]);
$$;

create or replace function public.resq_flow_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.resq_flow_has_active_role(array['admin']::public.app_role[]);
$$;

create or replace function public.resq_flow_current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = ''
as $$
  select ur.role
  from public.user_roles ur
  where ur.user_id = auth.uid()
    and ur.active
  order by case ur.role
    when 'admin' then 1
    when 'officer' then 2
    when 'manager' then 3
    when 'volunteer' then 4
    else 5
  end
  limit 1;
$$;

create or replace function public.resq_flow_owns_request(p_request_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.requests r
    where r.id = p_request_id
      and r.reporter_id = auth.uid()
  );
$$;
