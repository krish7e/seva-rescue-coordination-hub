import type { Priority } from '@/lib/data';

export interface RequestRow {
  id: string;
  tracking_code: string;
  details: string;
  created_at: string;
  updated_at?: string;
  status: string;
  verification: string;
  operational_priority: string | null;
  reported_severity: string;
  life_threatening: boolean;
  people_affected: number;
  latitude: number | null;
  longitude: number | null;
  landmark: string | null;
  categories?: string[] | null;
  is_anonymous?: boolean;
  contact_name?: string | null;
  contact_phone?: string | null;
  reporter_id?: string;
  accepted_at?: string | null;
  accepted_by?: string | null;
  missing_person?: Record<string, unknown> | null;
}

export interface RequestUpdateRow {
  id: string;
  message: string;
  citizen_visible: boolean;
  created_at: string;
}

export interface RequestFormValues {
  status: string;
  verification: string;
  priority: string;
}

export interface RequestAttachmentRow {
  id: string;
  storage_path: string;
  mime_type: string | null;
  created_at: string;
}

export const REQUEST_FIELDS =
  'id,tracking_code,details,created_at,updated_at,status,verification,operational_priority,reported_severity,life_threatening,people_affected,latitude,longitude,landmark,categories,is_anonymous,contact_name,contact_phone,reporter_id,accepted_at,accepted_by,missing_person';

export const REQUEST_STATUSES = [
  'received',
  'verified',
  'assigned',
  'en_route',
  'rescued',
  'handover',
  'closed',
] as const;

export const VERIFICATION_STATES = ['pending', 'verified', 'rejected'] as const;

export const OPERATIONAL_PRIORITIES = ['critical', 'high', 'medium', 'low'] as const;

export const REQUEST_STATUS_TITLES: Record<string, string> = {
  received: 'Received',
  verified: 'Verified',
  assigned: 'Assigned',
  en_route: 'En route',
  rescued: 'Rescued',
  handover: 'Medical handover',
  closed: 'Closed',
};

export const REQUEST_STATUS_TONE: Record<string, 'muted' | 'info' | 'primary' | 'medium' | 'low' | 'high' | 'critical'> = {
  received: 'critical',
  verified: 'info',
  assigned: 'primary',
  en_route: 'medium',
  rescued: 'low',
  handover: 'low',
  closed: 'muted',
};

export const CATEGORY_TITLES: Record<string, string> = {
  rescue: 'Rescue',
  medical: 'Medical',
  food: 'Food',
  shelter: 'Shelter',
  water_sanitation: 'Water & sanitation',
  utilities: 'Utilities',
  missing_person: 'Missing person',
  other: 'Other',
};

export type RequestTab = 'Active' | 'Assigned' | 'Completed';

const PRIORITY_ORDER: Record<Priority, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };

export function canUseCommandCentre(roles: { role: string; active: boolean }[]) {
  return roles.some((r) => r.active && (r.role === 'admin' || r.role === 'officer'));
}

export const label = (value: string) => value.replaceAll('_', ' ');

export function statusTitle(status: string) {
  return REQUEST_STATUS_TITLES[status] ?? label(status);
}

export function categoryTitle(category: string) {
  return CATEGORY_TITLES[category] ?? label(category);
}

/** Effective triage priority shown to command staff. */
export function priorityOf(row: Pick<RequestRow, 'operational_priority' | 'reported_severity' | 'life_threatening'>): Priority {
  const raw = String(row.operational_priority ?? '').toLowerCase();
  if (raw === 'critical' || raw === 'high' || raw === 'medium' || raw === 'low') {
    return (raw.charAt(0).toUpperCase() + raw.slice(1)) as Priority;
  }
  if (row.life_threatening) return 'Critical';
  const reported = String(row.reported_severity ?? '').toLowerCase();
  if (reported === 'critical' || reported === 'high' || reported === 'medium' || reported === 'low') {
    return (reported.charAt(0).toUpperCase() + reported.slice(1)) as Priority;
  }
  return 'Medium';
}

export function requestTab(status: string): RequestTab {
  if (status === 'received' || status === 'verified') return 'Active';
  if (status === 'assigned' || status === 'en_route') return 'Assigned';
  return 'Completed';
}

export function isOpenRequest(row: Pick<RequestRow, 'status'>) {
  return requestTab(row.status) !== 'Completed';
}

export function sortRequests<T extends Pick<RequestRow, 'operational_priority' | 'reported_severity' | 'life_threatening' | 'created_at' | 'accepted_at'>>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const priority = PRIORITY_ORDER[priorityOf(a)] - PRIORITY_ORDER[priorityOf(b)];
    if (priority !== 0) return priority;
    const accepted = Number(Boolean(a.accepted_at)) - Number(Boolean(b.accepted_at));
    if (accepted !== 0) return accepted;
    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

export function formatTimestamp(value: string | null | undefined) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
}
