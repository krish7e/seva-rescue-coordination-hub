import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Image as ImageIcon, MapPin, Phone, Send, UserRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button, PriorityTag, Tag, field } from '@/components/seva';
import { resqClient } from '@/lib/resq/client';
import { useLiveRequests } from '@/lib/resq/live';
import {
  categoryTitle,
  formatTimestamp,
  label,
  OPERATIONAL_PRIORITIES,
  priorityOf,
  REQUEST_STATUS_TONE,
  REQUEST_STATUSES,
  statusTitle,
  VERIFICATION_STATES,
  type RequestAttachmentRow,
  type RequestRow,
  type RequestUpdateRow,
} from '@/lib/resq/requests';
import { cn } from '@/lib/utils';

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  return (error as { message?: string } | null)?.message || fallback;
}

interface EvidenceItem {
  id: string;
  url: string | null;
  mime: string | null;
}

export function RequestPanel({
  request,
  className,
  onRequestUpdated,
}: {
  request: RequestRow;
  className?: string;
  onRequestUpdated?: (request: RequestRow) => void;
}) {
  const live = useLiveRequests();
  const [status, setStatus] = useState(request.status);
  const [verification, setVerification] = useState(request.verification);
  const [priority, setPriority] = useState(request.operational_priority ?? '');
  const [accepting, setAccepting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [actionError, setActionError] = useState('');

  const [updates, setUpdates] = useState<RequestUpdateRow[]>([]);
  const [updatesLoading, setUpdatesLoading] = useState(false);
  const [updatesError, setUpdatesError] = useState('');
  const [message, setMessage] = useState('');
  const [citizenVisible, setCitizenVisible] = useState(true);
  const [posting, setPosting] = useState(false);

  const [showEvidence, setShowEvidence] = useState(false);
  const [evidence, setEvidence] = useState<EvidenceItem[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');

  useEffect(() => {
    setStatus(request.status);
    setVerification(request.verification);
    setPriority(request.operational_priority ?? '');
  }, [request.id, request.status, request.verification, request.operational_priority]);

  useEffect(() => {
    setMessage('');
    setSaved(false);
    setActionError('');
    setShowEvidence(false);
    setEvidence([]);
    setEvidenceError('');
  }, [request.id]);

  const loadUpdates = useCallback(async () => {
    setUpdatesLoading(true);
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
        .eq('request_id', request.id)
        .order('created_at', { ascending: false })
        .limit(100);
      if (result.error) throw result.error;
      setUpdates(result.data ?? []);
    } catch (error) {
      setUpdatesError(errorMessage(error, 'Could not load updates.'));
    } finally {
      setUpdatesLoading(false);
    }
  }, [request.id]);

  useEffect(() => {
    void loadUpdates();
  }, [loadUpdates, live.revision]);

  async function accept() {
    if (accepting || request.accepted_at) return;
    setAccepting(true);
    setActionError('');
    try {
      await live.acceptRequest(request);
      toast.success(`${request.tracking_code} accepted and saved to Supabase`);
    } catch (error) {
      const next = errorMessage(error, 'Could not accept this request.');
      setActionError(next);
      toast.error(next);
    } finally {
      setAccepting(false);
    }
  }

  const changed = status !== request.status
    || verification !== request.verification
    || priority !== (request.operational_priority ?? '');

  async function saveChanges() {
    if (!changed || saving) return;
    setSaving(true);
    setSaved(false);
    setActionError('');
    try {
      const updated = await live.updateRequest(request, { status, verification, priority });
      setSaved(true);
      onRequestUpdated?.(updated);
      toast.success('Request changes saved to Supabase');
    } catch (error) {
      const next = errorMessage(error, 'Could not save changes.');
      setActionError(next);
      toast.error(next);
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
      await live.postUpdate(request, message.trim(), citizenVisible);
      setMessage('');
      toast.success(citizenVisible ? 'Update posted and visible to the citizen' : 'Internal update posted');
    } catch (error) {
      const next = errorMessage(error, 'Could not post update.');
      setActionError(next);
      toast.error(next);
    } finally {
      setPosting(false);
    }
  }

  async function toggleEvidence() {
    const next = !showEvidence;
    setShowEvidence(next);
    if (!next) return;
    setEvidenceLoading(true);
    setEvidenceError('');
    try {
      const db = resqClient() as unknown as {
        from: (table: string) => {
          select: (cols: string) => {
            eq: (col: string, val: string) => {
              order: (col: string, opts: { ascending: boolean }) => Promise<{ data: RequestAttachmentRow[] | null; error: { message?: string } | null }>;
            };
          };
        };
        storage: {
          from: (bucket: string) => {
            createSignedUrl: (path: string, expiresIn: number) => Promise<{ data: { signedUrl: string } | null; error: { message?: string } | null }>;
          };
        };
      };
      const result = await db
        .from('request_attachments')
        .select('id,storage_path,mime_type,created_at')
        .eq('request_id', request.id)
        .order('created_at', { ascending: false });
      if (result.error) throw result.error;
      const attachments = result.data ?? [];
      const bucket = db.storage.from('resq-flow-evidence');
      const items = await Promise.all(attachments.map(async (attachment) => {
        const signed = await bucket.createSignedUrl(attachment.storage_path, 3600);
        return {
          id: attachment.id,
          url: signed.error ? null : signed.data?.signedUrl ?? null,
          mime: attachment.mime_type,
        };
      }));
      setEvidence(items);
    } catch (error) {
      setEvidenceError(errorMessage(error, 'Could not load photo evidence.'));
    } finally {
      setEvidenceLoading(false);
    }
  }

  const missing = request.missing_person && typeof request.missing_person === 'object' ? request.missing_person : null;
  const missingText = (key: string) => {
    const value = missing?.[key];
    return typeof value === 'string' && value.trim() ? value : null;
  };
  const missingAge = missing?.['age'];
  const statusTone = REQUEST_STATUS_TONE[request.status] ?? 'muted';
  const acceptedTime = formatTimestamp(request.accepted_at);

  return (
    <div className={cn('space-y-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-muted-foreground">Tracking code</div>
          <h3 className="break-all font-mono text-lg font-bold text-primary">{request.tracking_code}</h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PriorityTag p={priorityOf(request)} />
          <Tag tone={statusTone}>{statusTitle(request.status)}</Tag>
          {request.accepted_at && <Tag tone="low">Accepted</Tag>}
        </div>
      </div>

      {!request.accepted_at ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-sm font-semibold"><Clock className="h-4 w-4 text-primary" />Awaiting command-centre acceptance</div>
            <p className="mt-1 text-xs text-muted-foreground">Accepting verifies the request, sets its triage priority, and saves your decision in Supabase. The citizen sees a confirmation update.</p>
          </div>
          <Button variant={priorityOf(request) === 'Critical' ? 'danger' : 'primary'} disabled={accepting} onClick={() => void accept()}>
            {accepting ? 'Accepting…' : 'Accept request'}
          </Button>
        </div>
      ) : (
        <p role="status" className="flex items-center gap-2 rounded-xl border border-success/40 bg-success/10 p-3 text-sm">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
          <span><strong>Accepted by command centre</strong>{acceptedTime ? ` · ${acceptedTime}` : ''}. Saved in Supabase and visible to the citizen.</span>
        </p>
      )}

      <div className="flex flex-wrap gap-2 text-xs">
        {request.categories?.map((category) => (
          <Tag key={category} tone="primary">{categoryTitle(category)}</Tag>
        ))}
        {request.life_threatening && <Tag tone="critical">Life-threatening</Tag>}
        {request.is_anonymous && <Tag tone="muted">Anonymous contact</Tag>}
      </div>

      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{request.details}</p>

      <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
        <div className="rounded-lg bg-secondary/50 p-2"><UserRound className="mb-1 h-4 w-4 text-primary" /><b className="text-sm">{request.people_affected}</b> people affected</div>
        <div className="rounded-lg bg-secondary/50 p-2"><AlertTriangle className="mb-1 h-4 w-4 text-primary" /><b className="text-sm capitalize">{label(request.verification)}</b><br />verification</div>
        <div className="rounded-lg bg-secondary/50 p-2"><Clock className="mb-1 h-4 w-4 text-primary" /><b className="text-sm">{formatTimestamp(request.created_at) || '—'}</b><br />reported</div>
        <div className="rounded-lg bg-secondary/50 p-2"><MapPin className="mb-1 h-4 w-4 text-primary" /><b className="text-sm">{request.latitude !== null && request.longitude !== null ? `${request.latitude.toFixed(4)}, ${request.longitude.toFixed(4)}` : '—'}</b><br />coordinates</div>
      </div>

      <div className="space-y-1 text-sm">
        <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-4 w-4 shrink-0 text-primary" /><span>{request.landmark || 'No landmark supplied'}</span></div>
        {!request.is_anonymous && (
          <div className="flex items-start gap-2 text-muted-foreground">
            <Phone className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{request.contact_name || 'Name not supplied'} · {request.contact_phone || 'No phone supplied'}</span>
          </div>
        )}
        <div className="text-xs text-muted-foreground">
          Reported severity: <span className="capitalize text-foreground">{label(request.reported_severity)}</span>
          {' · '}Officer priority: <span className="text-foreground">{request.operational_priority ? label(request.operational_priority) : 'Not set'}</span>
          {' · '}Verification: <span className="text-foreground">{label(request.verification)}</span>
        </div>
      </div>

      {missing && (
        <div className="rounded-xl border border-border bg-background/40 p-3 text-sm">
          <div className="text-xs font-semibold text-muted-foreground">Missing person details</div>
          <div className="mt-2 space-y-1 text-xs">
            <p><strong>Name / description:</strong> {missingText('description') || '—'}</p>
            {missingAge !== null && missingAge !== undefined && <p><strong>Age:</strong> {String(missingAge)}</p>}
            {missingText('identifying_features') && <p><strong>Clothing / features:</strong> {missingText('identifying_features')}</p>}
            {missingText('last_seen_at') && <p><strong>Last seen:</strong> {formatTimestamp(missingText('last_seen_at'))}</p>}
            {missingText('landmark') && <p><strong>Last-seen landmark:</strong> {missingText('landmark')}</p>}
          </div>
        </div>
      )}

      {request.accepted_at && (
        <div className="grid gap-3 rounded-xl border border-border bg-background/40 p-3 sm:grid-cols-3">
          <label className="space-y-1 text-xs font-semibold">
            Status
            <select aria-label="Status" className={cn(field, 'bg-card')} value={status} onChange={(event) => { setStatus(event.target.value); setSaved(false); }}>
              {REQUEST_STATUSES.map((value) => <option key={value} value={value}>{statusTitle(value)}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-semibold">
            Verification
            <select aria-label="Verification" className={cn(field, 'bg-card')} value={verification} onChange={(event) => { setVerification(event.target.value); setSaved(false); }}>
              {VERIFICATION_STATES.map((value) => <option key={value} value={value}>{label(value)}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-xs font-semibold">
            Operational priority
            <select aria-label="Operational priority" className={cn(field, 'bg-card')} value={priority} onChange={(event) => { setPriority(event.target.value); setSaved(false); }}>
              <option value="">Not reviewed</option>
              {OPERATIONAL_PRIORITIES.map((value) => <option key={value} value={value}>{label(value)}</option>)}
            </select>
          </label>
          <div className="flex items-center gap-3 sm:col-span-3">
            <Button size="sm" disabled={!changed || saving} onClick={() => void saveChanges()}>{saving ? 'Saving…' : 'Save changes'}</Button>
            {saved && <span role="status" className="text-xs text-primary">Changes saved in Supabase.</span>}
            {!changed && !saved && <span className="text-xs text-muted-foreground">Edit a field to save a change.</span>}
          </div>
        </div>
      )}

      <div className="space-y-3 border-t border-border pt-4">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-semibold">Officer updates &amp; citizen messages</h4>
          {updatesLoading && <span className="text-xs text-muted-foreground">Loading…</span>}
        </div>
        {updatesError && <p role="alert" className="text-xs text-critical">{updatesError}</p>}
        {!updatesLoading && !updatesError && updates.length === 0 && (
          <p className="text-xs text-muted-foreground">No updates posted yet.</p>
        )}
        <div className="space-y-2">
          {updates.map((update) => (
            <div key={update.id} className="rounded-lg border border-border bg-background/40 p-3 text-sm">
              <p className="whitespace-pre-wrap break-words">{update.message}</p>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {update.citizen_visible ? 'Visible to citizen' : 'Internal only'} · {formatTimestamp(update.created_at)}
              </p>
            </div>
          ))}
        </div>
        <form onSubmit={postUpdate} className="space-y-2">
          <textarea
            aria-label="Update message"
            className="w-full rounded-lg border border-border bg-background p-3 text-sm"
            rows={2}
            maxLength={2000}
            placeholder="Post an update to the citizen…"
            value={message}
            onChange={(event) => setMessage(event.target.value)}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2 text-xs font-medium">
              <input type="checkbox" checked={citizenVisible} onChange={(event) => setCitizenVisible(event.target.checked)} />
              Visible to citizen
            </label>
            <Button type="submit" size="sm" disabled={posting || !message.trim()}>
              <Send className="h-3.5 w-3.5" />{posting ? 'Posting…' : 'Post update'}
            </Button>
          </div>
        </form>
      </div>

      <div className="space-y-2 border-t border-border pt-4">
        <Button type="button" variant="ghost" size="sm" onClick={() => void toggleEvidence()}>
          <ImageIcon className="h-3.5 w-3.5" />{showEvidence ? 'Hide photo evidence' : 'Photo evidence'}
        </Button>
        {showEvidence && (
          <div className="space-y-2">
            {evidenceLoading && <p className="text-xs text-muted-foreground">Loading evidence…</p>}
            {evidenceError && <p role="alert" className="text-xs text-critical">{evidenceError}</p>}
            {!evidenceLoading && !evidenceError && evidence.length === 0 && <p className="text-xs text-muted-foreground">No photo evidence attached.</p>}
            <div className="grid grid-cols-2 gap-2">
              {evidence.map((item) => (
                <div key={item.id} className="overflow-hidden rounded-lg border border-border bg-background/40">
                  {item.url ? (
                    <a href={item.url} target="_blank" rel="noreferrer" className="block">
                      <img src={item.url} alt="Citizen-submitted evidence" className="h-32 w-full object-cover" />
                      <span className="block truncate p-2 text-[11px] text-primary">Open full image</span>
                    </a>
                  ) : (
                    <p className="p-3 text-xs text-critical">Could not create a private preview link.</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {actionError && <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 p-3 text-xs text-critical">{actionError}</p>}
    </div>
  );
}
