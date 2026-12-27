export interface RequestRow {
  id: string;
  tracking_code: string;
  details: string;
  created_at: string;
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
  updated_at?: string;
  missing_person?: Record<string, unknown> | null;
}

export interface RequestUpdateRow {
  id: string;
  message: string;
  citizen_visible: boolean;
  created_at: string;
}

export const REQUEST_FIELDS =
  'id,tracking_code,details,created_at,status,verification,operational_priority,reported_severity,life_threatening,people_affected,latitude,longitude,landmark,categories,is_anonymous,contact_name,contact_phone,reporter_id,updated_at,missing_person';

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

export function canUseCommandCentre(roles: { role: string; active: boolean }[]) {
  return roles.some((r) => r.active && (r.role === 'admin' || r.role === 'officer'));
}

export const label = (value: string) => value.replaceAll('_', ' ');
