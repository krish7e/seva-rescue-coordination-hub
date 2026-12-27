import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { resqClient } from '@/lib/resq/client';
import {
  canUseCommandCentre,
  label,
  OPERATIONAL_PRIORITIES,
  REQUEST_FIELDS,
  REQUEST_STATUSES,
  VERIFICATION_STATES,
  type RequestRow,
  type RequestUpdateRow,
} from '@/lib/resq/requests';

type Phase = 'loading' | 'signed-out' | 'denied' | 'ready' | 'error';
const button = 'rounded-lg border border-border bg-secondary px-4 py-2 text-sm font-semibold disabled:opacity-50';
const input = 'w-full rounded-lg border border-border bg-background p-3';
const select = 'rounded-lg border border-border bg-background px-3 py-2 text-sm';

function RequestCard({
  row,
  onChanged,
}: {
  row: RequestRow;
  onChanged: () => void;
}) {
  const [status, setStatus] = useState(row.status);
  const [verification, setVerification] = useState(row.verification);
  const [priority, setPriority] = useState(row.operational_priority ?? '');
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [saved, setSaved] = useState(false);

  const [showUpdates, setShowUpdates] = useState(false);
  const [updates, setUpdates] = useState<RequestUpdateRow[]>([]);
  const [updatesError, setUpdatesError] = useState('');
  const [loadingUpdates, setLoadingUpdates] = useState(false);
  const [message, setMessage] = useState('');
  const [citizenVisible, setCitizenVisible] = useState(true);
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    setStatus(row.status);
    setVerification(row.verification);
    setPriority(row.operational_priority ?? '');
  }, [row.status, row.verification, row.operational_priority]);

  async function loadUpdates() {
    setLoadingUpdates(true);
    setUpdatesError('');
    try {
      const db = resqClient() as unknown as {
        from: (table: string) => {
          select: (cols: string) => {
            eq: (col: string, val: string) => {
              order: (col: string, opts: { ascending: boolean }) => {
                limit: (n: number) => Promise<{ data: RequestUpdateRow[] | null; error: { message?: string } | null }>;
              };
            };
          };
        };
      };
      const result = await db
        .from('request_updates')
        .select('id,message,citizen_visible,created_at')
        .eq('request_id', row.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (result.error) throw result.error;
      setUpdates(result.data ?? []);
    } catch (error) {
      setUpdatesError(error instanceof Error ? error.message : 'Could not load updates.');
    } finally {
      setLoadingUpdates(false);
    }
  }

  async function toggleUpdates() {
    const next = !showUpdates;
    setShowUpdates(next);
    if (next) await loadUpdates();
  }

  async function saveChanges() {
    setSaving(true);
    setSaved(false);
    setActionError('');
    try {
      const db = resqClient();
      if (typeof db.rpc !== 'function') throw new Error('Backend is not available.');
      const result = await db.rpc('resq_flow_update_request', {
        p_request_id: row.id,
        p_status: status !== row.status ? status : null,
        p_verification: verification !== row.verification ? verification : null,
        p_operational_priority:
          priority !== (row.operational_priority ?? '') ? priority || null : null,
        p_priority_cleared: priority !== (row.operational_priority ?? '') && priority === '',
      });
      if (result.error) throw result.error;
      setSaved(true);
      onChanged();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not save changes.');
    } finally {
      setSaving(false);
    }
  }

  async function postUpdate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!message.trim() || posting) return;
    setPosting(true);
    setActionError('');
    try {
      const db = resqClient();
      if (typeof db.rpc !== 'function') throw new Error('Backend is not available.');
      const result = await db.rpc('resq_flow_add_request_update', {
        p_request_id: row.id,
        p_message: message.trim(),
        p_citizen_visible: citizenVisible,
      });
      if (result.error) throw result.error;
      setMessage('');
      setShowUpdates(true);
      await loadUpdates();
      onChanged();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : 'Could not post update.');
    } finally {
      setPosting(false);
    }
  }

  return (
    <article className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap justify-between gap-2">
        <h3 className="break-all font-mono text-sm text-primary">{row.tracking_code}</h3>
        <span className="capitalize">{label(row.status)}</span>
      </div>
      <p className="whitespace-pre-wrap break-words">{row.details}</p>
      <div className="flex flex-wrap gap-4 text-sm">
        <span>People: {row.people_affected}</span>
        <span>Reported severity: {label(row.reported_severity)}</span>
        <span>Officer priority: {row.operational_priority ? label(row.operational_priority) : 'Not reviewed'}</span>
        <span>Verification: {label(row.verification)}</span>
        {row.life_threatening && <strong className="text-critical">Life-threatening reported</strong>}
      </div>
      {row.categories && row.categories.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {row.categories.map((category) => (
            <span key={category} className="rounded border border-border px-2 py-0.5 capitalize">
              {label(category)}
            </span>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">
        {row.landmark || 'No landmark supplied'} ·{' '}
        {row.latitude !== null && row.longitude !== null
          ? `${row.latitude}, ${row.longitude}`
          : 'Location not supplied'}{' '}
        · {new Date(row.created_at).toLocaleString()}
      </p>
      {!row.is_anonymous && (row.contact_name || row.contact_phone) && (
        <p className="text-sm text-muted-foreground">
          Contact: {row.contact_name || 'Not supplied'} · {row.contact_phone || 'No phone'}
        </p>
      )}
      {row.is_anonymous && <p className="text-xs text-muted-foreground">Submitted anonymously (account still linked).</p>}

      <div className="grid gap-3 rounded-lg border border-border bg-background/40 p-3 md:grid-cols-4">
        <label className="space-y-1 text-xs font-semibold">
          Status
          <select className={`${select} w-full`} value={status} onChange={(e) => setStatus(e.target.value)}>
            {REQUEST_STATUSES.map((s) => (
              <option key={s} value={s}>{label(s)}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold">
          Verification
          <select className={`${select} w-full`} value={verification} onChange={(e) => setVerification(e.target.value)}>
            {VERIFICATION_STATES.map((v) => (
              <option key={v} value={v}>{label(v)}</option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-xs font-semibold">
          Operational priority
          <select className={`${select} w-full`} value={priority} onChange={(e) => setPriority(e.target.value)}>
            <option value="">Not reviewed</option>
            {OPERATIONAL_PRIORITIES.map((p) => (
              <option key={p} value={p}>{label(p)}</option>
            ))}
          </select>
        </label>
        <div className="flex items-end gap-2">
          <button type="button" className={button} disabled={saving} onClick={() => void saveChanges()}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
      {saved && <p role="status" className="text-xs text-primary">Changes saved.</p>}

      <div className="space-y-3 border-t border-border pt-3">
        <button type="button" className={button} onClick={() => void toggleUpdates()}>
          {showUpdates ? 'Hide updates' : 'Show updates'}
        </button>
        {showUpdates && (
          <div className="space-y-3">
            {loadingUpdates && <p className="text-xs text-muted-foreground">Loading updates…</p>}
            {updatesError && <p role="alert" className="text-xs text-critical">{updatesError}</p>}
            {!loadingUpdates && updates.length === 0 && (
              <p className="text-xs text-muted-foreground">No updates posted yet.</p>
            )}
            {updates.map((update) => (
              <div key={update.id} className="rounded-lg border border-border bg-background/40 p-3 text-sm">
                <p className="whitespace-pre-wrap break-words">{update.message}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {update.citizen_visible ? 'Visible to citizen' : 'Internal only'} ·{' '}
                  {new Date(update.created_at).toLocaleString()}
                </p>
              </div>
            ))}
            <form onSubmit={postUpdate} className="space-y-2">
              <textarea
                className={input}
                rows={2}
                maxLength={2000}
                placeholder="Post an update to the citizen…"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-xs font-medium">
                  <input
                    type="checkbox"
                    checked={citizenVisible}
                    onChange={(e) => setCitizenVisible(e.target.checked)}
                  />
                  Visible to citizen
                </label>
                <button type="submit" className={button} disabled={posting || !message.trim()}>
                  {posting ? 'Posting…' : 'Post update'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
      {actionError && <p role="alert" className="text-xs text-critical">{actionError}</p>}
    </article>
  );
}

export function ResQConnection({ children }: { children: ReactNode }) {
  const [phase, setPhase] = useState<Phase>('loading');
  const [session, setSession] = useState<Session | null>(null);
  const [rows, setRows] = useState<RequestRow[]>([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [demo, setDemo] = useState(false);
  const [page, setPage] = useState(0);
  const [more, setMore] = useState(false);
  const [lastLoaded, setLastLoaded] = useState('');
  const generation = useRef(0);
  const sessionRef = useRef<Session | null>(null);
  const loadRef = useRef<(current: Session | null, opts?: { silent?: boolean }) => Promise<void>>(async () => {});
  const pageSize = 50;

  const load = useCallback(async (current: Session | null, opts?: { silent?: boolean }) => {
    const silent = opts?.silent ?? false;
    const ticket = ++generation.current;
    if (!silent) {
      setRows([]);
      setMessage('');
      setMore(false);
      setPhase(current ? 'loading' : 'signed-out');
    }
    if (!current) return;
    try {
      const db = resqClient();
      const roles = await db.from('user_roles').select('role,active').eq('user_id', current.user.id).eq('active', true);
      if (roles.error) throw roles.error;
      if (ticket !== generation.current) return;
      if (!canUseCommandCentre(roles.data ?? [])) {
        setPhase('denied');
        setDemo(false);
        setRows([]);
        return;
      }
      // RLS limits this query to command officers/admins; no service key used.
      const result = await db.from('requests').select(REQUEST_FIELDS)
        .order('created_at', { ascending: false }).order('id', { ascending: false })
        .range(page * pageSize, page * pageSize + pageSize);
      if (result.error) throw result.error;
      if (ticket !== generation.current) return;
      setMore(result.data.length > pageSize);
      setRows(result.data.slice(0, pageSize) as RequestRow[]);
      setLastLoaded(new Date().toLocaleTimeString());
      setPhase('ready');
    } catch (error) {
      if (ticket !== generation.current) return;
      setRows([]);
      setDemo(false);
      setPhase('error');
      setMessage(error instanceof Error ? error.message : (error as { message?: string })?.message ?? 'Could not load requests. Try again.');
    }
  }, [page]);

  loadRef.current = load;

  useEffect(() => {
    let alive = true;
    const db = resqClient();
    // No asynchronous Supabase work inside the auth callback (avoids auth locks).
    const { data: { subscription } } = db.auth.onAuthStateChange((_event, next) => {
      if (!alive) return;
      const previousUserId = sessionRef.current?.user.id ?? null;
      const nextUserId = next?.user.id ?? null;
      // Token refresh / duplicate auth events must not blank the loaded queue.
      if (previousUserId === nextUserId) {
        if (next) sessionRef.current = next;
        return;
      }
      ++generation.current;
      setPage(0);
      sessionRef.current = next;
      setSession(next);
      setRows([]);
      setDemo(false);
      setPhase(next ? 'loading' : 'signed-out');
    });
    return () => { alive = false; ++generation.current; subscription.unsubscribe(); };
  }, []);

  useEffect(() => { void load(session); }, [session, load]);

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
    const channel = db.channel('seva-command-requests')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, () => {
        void loadRef.current(sessionRef.current, { silent: true });
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'request_updates' }, () => {
        void loadRef.current(sessionRef.current, { silent: true });
      })
      .subscribe();
    return () => {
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
    setDemo(false);
    setBusy(true);
    setMessage('');
    try {
      const { error } = await resqClient().auth.signOut({ scope: 'local' });
      if (error) throw error;
      sessionRef.current = null;
      setSession(null);
      setPage(0);
      setPhase('signed-out');
    } catch {
      setPhase('error');
      setMessage('Sign-out failed. Please retry.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-card px-6 py-4">
        <div>
          <h1 className="font-display text-xl font-bold text-primary">ResQ-Flow</h1>
          <p className="text-xs text-muted-foreground">Command Centre · Shared Supabase operations console</p>
        </div>
        {session && (
          <div className="flex items-center gap-3">
            <span className="max-w-52 truncate text-sm">{session.user.email}</span>
            <button className={button} disabled={busy} onClick={() => void logout()}>Sign out</button>
          </div>
        )}
      </header>
      {demo && phase === 'ready' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-secondary p-4 text-sm">
            <p><strong>Demo preview.</strong> These pages use simulated local data. Their actions do not change Supabase.</p>
            <button className={button} onClick={() => setDemo(false)}>Back to live requests</button>
          </div>
          {children}
        </>
      ) : (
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
          {phase === 'ready' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-bold">SOS requests</h2>
                  <p className="text-sm text-muted-foreground">
                    Live shared-backend records · permitted area only · refreshed {lastLoaded}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button className={button} onClick={() => void load(sessionRef.current, { silent: true })}>Refresh</button>
                  <button className={button} onClick={() => setDemo(true)}>Open original demo</button>
                </div>
              </div>
              <p className="text-sm text-muted-foreground">
                Review requests, update status / verification / priority, and post citizen-visible updates. Changes sync live to the ResQ-Flow app.
              </p>
              {rows.length === 0 ? (
                <div className="rounded-xl border border-border bg-card p-8">
                  <h3 className="font-bold">No requests visible</h3>
                  <p className="mt-2 text-sm text-muted-foreground">
                    There are no reports yet. Submit one from the ResQ-Flow app and it will appear here.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  {rows.map((row) => (
                    <RequestCard
                      key={row.id}
                      row={row}
                      onChanged={() => void loadRef.current(sessionRef.current, { silent: true })}
                    />
                  ))}
                </div>
              )}
              <div className="flex items-center gap-3">
                <button className={button} disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Previous</button>
                <span>Page {page + 1}</span>
                <button className={button} disabled={!more} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </>
          )}
        </main>
      )}
    </div>
  );
}
