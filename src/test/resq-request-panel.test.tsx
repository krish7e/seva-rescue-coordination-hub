import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestPanel } from '../components/resq/RequestPanel';
import { LiveRequestsContext, type LiveRequestsValue } from '../lib/resq/live';
import type { RequestRow } from '../lib/resq/requests';

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

vi.mock('../lib/resq/client', () => ({
  resqClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => ({
          order: () => ({
            limit: async () => ({ data: [], error: null }),
            then: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    }),
    storage: {
      from: () => ({
        createSignedUrl: async () => ({ data: null, error: { message: 'not used' } }),
      }),
    },
  }),
}));

const baseRow: RequestRow = {
  id: 'request-1',
  tracking_code: 'RESQ-TEST-0001',
  details: 'Family trapped on a rooftop and needs rescue.',
  created_at: '2026-01-01T00:00:00Z',
  status: 'received',
  verification: 'pending',
  operational_priority: null,
  reported_severity: 'high',
  life_threatening: false,
  people_affected: 3,
  latitude: 26.1,
  longitude: 92.6,
  landmark: 'Test Ghat',
  categories: ['rescue'],
  is_anonymous: false,
  contact_name: 'Test Citizen',
  contact_phone: '+91 9876543210',
  accepted_at: null,
  accepted_by: null,
};

function makeLive(overrides: Partial<LiveRequestsValue> = {}): LiveRequestsValue {
  return {
    session: { user: { id: 'officer-1', email: 'officer@example.com' } } as LiveRequestsValue['session'],
    rows: [baseRow],
    loading: false,
    error: '',
    lastLoaded: '',
    revision: 0,
    refresh: vi.fn(async () => {}),
    acceptRequest: vi.fn(async (row: RequestRow) => ({ ...row, accepted_at: '2026-01-01T00:05:00Z' })),
    updateRequest: vi.fn(async (row: RequestRow) => row),
    postUpdate: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    ...overrides,
  };
}

function renderPanel(row: RequestRow, live: LiveRequestsValue) {
  return render(
    <LiveRequestsContext.Provider value={live}>
      <RequestPanel request={row} />
    </LiveRequestsContext.Provider>,
  );
}

beforeEach(() => {
  toast.success.mockReset();
  toast.error.mockReset();
});

describe('RequestPanel acceptance workflow', () => {
  it('accepts a pending request through the live Supabase handler', async () => {
    const live = makeLive();
    renderPanel(baseRow, live);
    expect(screen.getByText('Awaiting command-centre acceptance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept request' }));
    await waitFor(() => expect(live.acceptRequest).toHaveBeenCalledWith(baseRow));
    expect(toast.success).toHaveBeenCalledWith('RESQ-TEST-0001 accepted and saved to Supabase');
  });

  it('shows the accepted state and officer controls for an accepted request', async () => {
    const accepted = {
      ...baseRow,
      status: 'verified',
      verification: 'verified',
      operational_priority: 'high',
      accepted_at: '2026-01-01T00:05:00Z',
    };
    renderPanel(accepted, makeLive({ rows: [accepted] }));
    expect(screen.getByText(/Accepted by command centre/)).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Status' })).toHaveValue('verified');
    expect(screen.getByRole('combobox', { name: 'Operational priority' })).toHaveValue('high');
    expect(screen.queryByRole('button', { name: 'Accept request' })).not.toBeInTheDocument();
  });
});
