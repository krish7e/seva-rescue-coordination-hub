# Seva Rescue Coordination Hub

Build SEVA, a responsive disaster-response platform matching the attached images’ premium dark navy/cyan UI. Create all 10 pictured pages with working navigation, interactive maps, risk grids, SOS tracking, rescue assignments, flood-search simulation, NGO coordination, resource dispatch, shelters, verified alerts and settings. Connect workflows using shared realistic demo data; make buttons, filters and forms functional. Include role-based views and mobile-friendly Citizen SOS. Clearly label simulated predictions and offline features. Match the images closely—no placeholder pages.
Use exactly the ui/ux design and features of the images

This project was built with [Lovable](https://lovable.dev).

**Live app**: https://seva-rescue-coordination-hub.vercel.app

Deployments run on Vercel, linked to `main` in this repository. Add the browser-safe `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` environment variables in Vercel (the app also falls back to the shared project values below).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/6843712c-bea7-4d57-adcd-5bcfa403ca08).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```

## Shared Supabase backend

This hub shares the Supabase project `seva-resq-backend` (`broeevhjxcwfvmkkvdpk`, region `ap-south-1`) with `resq-flow-app`.
The canonical schema, RLS policies, RPCs, storage bucket and setup instructions live in [`supabase/README.md`](supabase/README.md).

Browser-safe configuration (copy `.env.example` to `.env.local` to override):

```sh
VITE_SUPABASE_URL=https://broeevhjxcwfvmkkvdpk.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_jEPo40Xka1sXNbcLRg2Ttg_kKVv4LRp
```

Never put a service-role/secret key in this app. Officer/admin access requires an active row in `public.user_roles` (see `supabase/README.md`). Signing in alone never grants access.

After officer sign-in, the main **Command Centre** and **Rescue Operations** pages show live citizen requests from Supabase. **Accept request** persists `accepted_at` / `accepted_by`, verifies the request, assigns triage priority and posts a citizen-visible acknowledgement through `resq_flow_accept_request`. Flood, team, shelter, resource and alert figures on other dashboard panels remain clearly labelled simulation data.
