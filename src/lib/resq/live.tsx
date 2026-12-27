import { createContext, useContext } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { RequestFormValues, RequestRow } from './requests';

export interface LiveRequestsValue {
  session: Session;
  rows: RequestRow[];
  loading: boolean;
  error: string;
  lastLoaded: string;
  /** Bumped whenever a request/update mutation or realtime event happens. */
  revision: number;
  refresh: () => Promise<void>;
  acceptRequest: (row: RequestRow) => Promise<RequestRow>;
  updateRequest: (row: RequestRow, values: RequestFormValues) => Promise<RequestRow>;
  postUpdate: (row: RequestRow, message: string, citizenVisible: boolean) => Promise<void>;
  signOut: () => Promise<void>;
}

export const LiveRequestsContext = createContext<LiveRequestsValue | null>(null);

export function useLiveRequests() {
  const value = useContext(LiveRequestsContext);
  if (!value) throw new Error('useLiveRequests must be used inside the signed-in command centre');
  return value;
}
