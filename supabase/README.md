# Shared Supabase backend (SEVA hub + ResQ-Flow app)

Both GitHub repositories share this single Supabase project:

| | |
| --- | --- |
| Project name | `seva-resq-backend` |
| Project ref | `broeevhjxcwfvmkkvdpk` |
| API URL | `https://broeevhjxcwfvmkkvdpk.supabase.co` |
| Region | `ap-south-1` |

- **`resq-flow-app`** (citizen side): email/password auth, SOS submission via `resq_flow_submit_request`, private photo upload via `resq_flow_reserve_attachment`, tracking own reports and officer updates.
- **`seva-rescue-coordination-hub`** (command side): officer/admin sign-in, live request queue with RLS-scoped reads, one-click request acceptance via `resq_flow_accept_request` (stored as `accepted_at` / `accepted_by`), status/verification/priority updates via `resq_flow_update_request`, and citizen-visible updates via `resq_flow_add_request_update`.

No secret/service-role key is shipped to either browser app. Both apps use the project URL + **publishable** key (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`); RLS and security-definer RPCs are the authority.

## Apply migrations

The migrations live in this folder (`supabase/migrations`) and are the single source of truth for the shared backend.

```powershell
npx supabase link --project-ref broeevhjxcwfvmkkvdpk
npx supabase db push
```

## Database overview

| Table / object | Purpose |
| --- | --- |
| `profiles` | One row per auth user (auto-created by trigger). |
| `user_roles` | Roles `citizen`, `volunteer`, `manager`, `officer`, `admin`; `active` flag. Every signup gets `citizen`. |
| `requests` | SOS reports: details, categories, severity, status, verification, operational priority, acceptance (`accepted_at`, `accepted_by`), people, location, landmark, optional anonymous contact, missing-person JSON, idempotency key (`reporter_id`, `submission_id`). |
| `request_updates` | Officer/system updates; citizens only see `citizen_visible = true` rows on their own reports. |
| `request_attachments` | Reserved private storage paths per request. |
| `storage.buckets` | Private `resq-flow-evidence` bucket (5 MB, JPG/PNG/WebP). |

### RPCs

| RPC | Caller | Purpose |
| --- | --- | --- |
| `resq_flow_submit_request(...)` | authenticated citizen | Validates + inserts a request; idempotent on `(reporter_id, p_submission_id)`; returns request UUID. |
| `resq_flow_reserve_attachment(p_request_id, p_extension)` | request owner | Reserves a private storage path, returns it for upload. |
| `resq_flow_accept_request(p_request_id, p_operational_priority)` | active `officer` / `admin` | Accepts a request: stores `accepted_at` / `accepted_by`, sets status `verified` + verification `verified` when still pending, assigns default priority, and posts a citizen-visible acknowledgement update. Idempotent on retry. |
| `resq_flow_update_request(p_request_id, p_status, p_verification, p_operational_priority, p_priority_cleared)` | active `officer` / `admin` | Updates status, verification, priority. |
| `resq_flow_add_request_update(p_request_id, p_message, p_citizen_visible)` | active `officer` / `admin` | Posts an update visible to the citizen. |

## Creating the first officer account

1. Sign up in the ResQ-Flow app (or Supabase Dashboard -> Authentication -> Add user) with your email.
2. In the Supabase SQL editor (or with the service-role key), grant the officer role:

```sql
insert into public.user_roles (user_id, role, active)
select id, 'officer', true
from auth.users
where email = 'you@example.com'
on conflict (user_id, role) do update set active = true;
```

The hub's command centre only unlocks for active `officer` or `admin` roles. Writes to `user_roles` are intentionally service-role / SQL only.

## Security notes

- `anon` has no table privileges at all.
- `authenticated` can only `SELECT` rows allowed by RLS, update its own profile name/phone, and execute the RPCs above; there are no direct write policies on `requests`, `request_updates`, or `request_attachments`.
- Storage object policies only allow uploading to a path that was reserved for the caller's own request, and reading evidence only for the reporter or command officers.
- Realtime publishes `requests` and `request_updates` with RLS applied.
