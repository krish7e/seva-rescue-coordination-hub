import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { resqClient } from '@/lib/resq/client';
import { LiveRequestsContext, type LiveRequestsValue } from '@/lib/resq/live';
import {
  canUseCommandCentre,
  REQUEST_FIELDS,
  type RequestFormValues,
  type RequestRow,
} from '@/lib/resq/requests';

type Phase = 'loading' | 'signed-out' | 'denied' | 'ready' | 'error';

const button = 'rounded-lg border border-border bg-secondary px-4 py-2 text-sm font-semibold disabled:opacity-50';
const input = 'w-full rounded-lg border border-border bg-background p-3';
const PAGE_SIZE = 200;

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  const message = (error as { message?: string } | null)?.message;
  return message || fallback;
}

export function ResQConnection({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [message, setMessage] = useState('');
  const [syncError, setSyncError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [lastLoaded, setLastLoaded] = useState('');
  const [revision, setRevision] = useState(0);
  const generation = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  const initialised = useRef(false);
  const loadRef = useRef<(current: Session | null, opts?: { silent?: boolean }) => Promise<void>>(async () => {});

  const load = useCallback(async (current: Session | null, opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    const ticket = ++generation.current;
    if (!current) {
      setRows([]);
      setSyncError('');
      setLoading(false);
      setPhase('signed-out');
      return;
    }
    if (!silent) {
      setRows([]);
      setMessage('');
      setSyncError('');
      setLoading(false);
      setPhase('loading');
    } else {
      setLoading(true);
    }
    try {
      const db = resqClient();
      const roles = await db.from('user_roles').select('role,active').eq('user_id', current.user.id).eq('active', true);
      if (roles.error) throw roles.error;
      if (ticket !== generation.current) return;
      if (!canUseCommandCentre(roles.data ?? [])) {
        setRows([]);
        setSyncError('');
        setLoading(false);
        setPhase('denied');
        return;
      }
      // RLS limits this query to command officers/admins; no service key is used.
      const result = await db.from('requests').select(REQUEST_FIELDS)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(0, PAGE_SIZE);
      if (result.error) throw result.error;
      if (ticket !== generation.current) return;
      setRows((result.data ?? []).slice(0, PAGE_SIZE) as RequestRow[]);
      setLastLoaded(new Date().toLocaleTimeString());
      setSyncError('');
      setPhase('ready');
    } catch (error) {
      if (ticket !== generation.current) return;
      const nextMessage = errorMessage(error, 'Could not load requests. Check your connection and try again.');
      if (silent) {
        setSyncError(nextMessage);
      } else {
        setRows([]);
        setSyncError('');
        setMessage(nextMessage);
        setPhase('error');
      }
    } finally {
      if (ticket === generation.current) setLoading(false);
    }
  }, []);

  loadRef.current = load;

  useEffect(() => {
    let alive = true;
    const db = resqClient();
    // No asynchronous Supabase work inside the auth callback (avoids auth locks).
    const { data: { subscription } } = db.auth.onAuthStateChange((_event, next) => {
      if (!alive) return;
      const previousUserId = sessionRef.current?.user.id ?? null;
      const nextUserId = next?.user.id ?? null;
      const firstEvent = !initialised.current;
      initialised.current = true;
      // Token refresh / duplicate auth events must not blank the loaded queue.
      if (!firstEvent && previousUserId === nextUserId) {
        if (next) sessionRef.current = next;
        return;
      }
      ++generation.current;
      sessionRef.current = next;
      setSession(next);
      setRows([]);
      setSyncError('');
      setMessage('');
      setLoading(false);
      setPhase(next ? 'loading' : 'signed-out');
    });
    return () => { alive = false; ++generation.current; subscription.unsubscribe(); };
  }, []);

  useEffect(() => { void load(session); }, [session, load]);

  const refresh = useCallback(async () => {
    await loadRef.current(sessionRef.current, { silent: true });
  }, []);

  const replaceRow = useCallback((updated: RequestRow) => {
    setRows((previous) => previous.map((row) => (row.id === updated.id ? { ...row, ...updated } : row)));
    setRevision((value) => value + 1);
  }, []);

  const acceptRequest = useCallback(async (row: RequestRow) => {
    const db = resqClient();
    if (typeof db.rpc !== 'function') throw new Error('Backend is not available.');
    const result = await db.rpc('resq_flow_accept_request', {
      p_request_id: row.id,
      p_operational_priority: null,
    });
    if (result.error) throw result.error;
    if (!result.data) throw new Error('Backend did not return the accepted request.');
    const updated = result.data as RequestRow;
    replaceRow(updated);
    return updated;
  }, [replaceRow]);

  const updateRequest = useCallback(async (row: RequestRow, values: RequestFormValues) => {
    const p_status = values.status !== row.status ? values.status : null;
    const p_verification = values.verification !== row.verification ? values.verification : null;
    const priorityChanged = values.priority !== (row.operational_priority ?? '');
    const p_operational_priority = priorityChanged ? values.priority || null : null;
    const p_priority_cleared = priorityChanged && values.priority === '';
    if (!p_status && !p_verification && !priorityChanged) return row;

    const db = resqClient();
    if (typeof db.rpc !== 'function') throw new Error('Backend is not available.');
    const result = await db.rpc('resq_flow_update_request', {
      p_request_id: row.id,
      p_status,
      p_verification,
      p_operational_priority,
      p_priority_cleared,
    });
    if (result.error) throw result.error;
    if (!result.data) throw new Error('Backend did not return the updated request.');
    const updated = result.data as RequestRow;
    replaceRow(updated);
    return updated;
  }, [replaceRow]);

  const postUpdate = useCallback(async (row: RequestRow, message: string, citizenVisible: boolean) => {
    const db = resqClient();
    if (typeof db.rpc !== 'function') throw new Error('Backend is not available.');
    const result = await db.rpc('resq_flow_add_request_update', {
      p_request_id: row.id,
      p_message: message,
      p_citizen_visible: citizenVisible,
    });
    if (result.error) throw result.error;
    setRevision((value) => value + 1);
  }, []);

  // Live refresh when a citizen submits a request or an officer posts an update.
  const userId = session?.user.id;
  useEffect(() => {
    if (!userId) return;
    type RealtimeChannelLike = {
      on: (event: string, filter: unknown, cb: () => void) => RealtimeChannelLike;
      subscribe: () => RealtimeChannelLike;
    };
    const db = resqClient() as unknown as {
      channel?: (name: string) => RealtimeChannelLike;
      removeChannel?: (channel: RealtimeChannelLike) => Promise<unknown>;
    };
    if (typeof db.channel !== 'function') return; // unit-test mocks may not implement realtime
    const channel = db.channel(`seva-command-requests-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, () => {
        setRevision((value) => value + 1);
        void loadRef.current(sessionRef.current, { silent: true });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'request_updates' }, () => {
        setRevision((value) => value + 1);
        void loadRef.current(sessionRef.current, { silent: true });
      })
      .subscribe();
    // Realtime is the primary path; a slow poll is a safety net for restricted networks.
    const fallback = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadRef.current(sessionRef.current, { silent: true });
    }, 20000);
    return () => {
      window.clearInterval(fallback);
      if (typeof db.removeChannel === 'function') void db.removeChannel(channel);
    };
  }, [userId]);

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const { error } = await resqClient().auth.signInWithPassword({
        email: String(form.get('email')).trim(),
        password: String(form.get('password')),
      });
      if (error) setMessage(error.message);
    } catch {
      setMessage('Unable to reach Supabase. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    ++generation.current;
    setRows([]);
    setSyncError('');
    setBusy(true);
    setMessage('');
    try {
      const { error } = await resqClient().auth.signOut({ scope: 'local' });
      if (error) throw error;
      sessionRef.current = null;
      setSession(null);
      setPhase('signed-out');
    } catch {
      setPhase('error');
      setMessage('Sign-out failed. Please retry.');
    } finally {
      setBusy(false);
    }
  }

  const value: LiveRequestsValue | null = phase === 'ready' && session ? {
    session,
    rows,
    loading,
    error: syncError,
    lastLoaded,
    revision,
    refresh,
    acceptRequest,
    updateRequest,
    postUpdate,
    signOut: logout,
  } : null;

  if (value) {
    return <LiveRequestsContext.Provider value={value}>{children}</LiveRequestsContext.Provider>;
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-6 py-4">
        <div>
          <h1 className="font-display text-xl font-bold text-primary">SEVA Command Centre</h1>
          <p className="text-xs text-muted-foreground">Shared Supabase operations console</p>
        </div>
        {session && (
          <div className="flex items-center gap-3">
            <span className="max-w-52 truncate text-sm">{session.user.email}</span>
            <button className={button} disabled={busy} onClick={() => void logout()}>Sign out</button>
          </div>
        )}
      </header>
      <main className="mx-auto max-w-6xl space-y-5 p-6">
        {message && <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 p-4">{message}</p>}
        {phase === 'signed-out' && (
          <form onSubmit={login} className="mx-auto mt-12 max-w-md space-y-4 rounded-xl border border-border bg-card p-6">
            <h2 className="text-2xl font-bold">Officer sign in</h2>
            <p className="text-sm text-muted-foreground">
              Sign in with your command-centre account. Officer or admin access must be granted separately.
            </p>
            <label className="block space-y-2"><span>Email</span><input className={input} type="email" name="email" autoComplete="username" required /></label>
            <label className="block space-y-2"><span>Password</span><input className={input} type="password" name="password" autoComplete="current-password" required /></label>
            <button className={`${button} w-full bg-primary text-primary-foreground`} disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
          </form>
        )}
        {phase === 'loading' && <p role="status">Checking access and loading requests…</p>}
        {phase === 'denied' && (
          <section className="rounded-xl border border-border bg-card p-6">
            <h2 className="text-xl font-bold">Login successful — officer access pending</h2>
            <p className="mt-2">Your account has no active admin or officer role. A project administrator must grant access. Signing in does not grant it automatically.</p>
            <button className={`${button} mt-4`} onClick={() => void load(sessionRef.current)}>Recheck access</button>
          </section>
        )}
        {phase === 'error' && <button className={button} onClick={() => void load(sessionRef.current)}>Retry connection</button>}
      </main>
    </div>
  );
}
