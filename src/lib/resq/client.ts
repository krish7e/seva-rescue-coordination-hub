import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Shared SEVA / ResQ-Flow Supabase backend (public browser credentials only).
// RLS + security-definer RPCs are the authority for access; never put a
// service-role/secret key here.
export const RESQ_URL =
  import.meta.env['VITE_SUPABASE_URL'] ||
  'https://broeevhjxcwfvmkkvdpk.supabase.co';

const RESQ_PUBLISHABLE_KEY =
  import.meta.env['VITE_SUPABASE_PUBLISHABLE_KEY'] ||
  import.meta.env['VITE_SUPABASE_ANON_KEY'] ||
  'sb_publishable_jEPo40Xka1sXNbcLRg2Ttg_kKVv4LRp';

function isNewSupabaseApiKey(value: string): boolean {
  return value.startsWith('sb_publishable_') || value.startsWith('sb_secret_');
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== 'undefined' && input instanceof Request ? input.headers : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    // New Supabase API keys are opaque strings, not bearer JWTs.
    if (isNewSupabaseApiKey(supabaseKey) && headers.get('Authorization') === `Bearer ${supabaseKey}`) {
      headers.delete('Authorization');
    }
    headers.set('apikey', supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

let client: SupabaseClient | undefined;

export function resqClient() {
  if (typeof window === 'undefined') throw new Error('ResQ client is browser-only');
  return (client ??= createClient(RESQ_URL, RESQ_PUBLISHABLE_KEY, {
    global: { fetch: createSupabaseFetch(RESQ_PUBLISHABLE_KEY) },
    auth: {
      storageKey: 'resq-flow-command-auth',
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
  }));
}
