import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ResQConnection } from '../components/resq/Connection';
import { useLiveRequests } from '../lib/resq/live';
import { canUseCommandCentre } from '../lib/resq/requests';

const row = {
  id: '1',
  tracking_code: 'RESQ-TEST',
  details: 'Test rescue report',
  status: 'received',
  verification: 'pending',
  reported_severity: 'high',
  operational_priority: null,
  people_affected: 2,
  latitude: 26.1,
  longitude: 92.6,
  landmark: 'Test Ghat',
  created_at: '2026-01-01T00:00:00Z',
  life_threatening: false,
  accepted_at: null,
  accepted_by: null,
};

const mocks = vi.hoisted(() => ({
  callback: null as null | ((event: string, session: unknown) => void),
  roles: [] as { role: string; active: boolean }[],
  requestRead: vi.fn(),
  logout: vi.fn(),
  login: vi.fn(),
  rpc: vi.fn(),
}));

vi.mock('../lib/resq/client', () => ({
  resqClient: () => ({
    auth: {
      onAuthStateChange: (callback: typeof mocks.callback) => {
        mocks.callback = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      signInWithPassword: mocks.login,
      signOut: mocks.logout,
    },
    rpc: mocks.rpc,
    from: (table: string) => {
      if (table === 'user_roles') {
        return { select: () => ({ eq: () => ({ eq: async () => ({ data: mocks.roles, error: null }) }) }) };
      }
      mocks.requestRead();
      const query = {
        order: () => query,
        range: async () => ({ data: [row], error: null }),
      };
      return { select: () => query };
    },
  }),
}));

function TestDashboard() {
  const live = useLiveRequests();
  return (
    <div>
      <div>Live command dashboard</div>
      {live.rows.map((request) => (
        <div key={request.id}>
          <span>{request.details}</span>
          <span>Officer priority: {request.operational_priority ?? 'Not reviewed'}</span>
          <span>{request.accepted_at ? 'Accepted in Supabase' : 'Awaiting acceptance'}</span>
          <button onClick={() => void live.acceptRequest(request)}>Accept request</button>
          <button onClick={() => void live.updateRequest(request, {
            status: 'verified',
            verification: request.verification,
            priority: request.operational_priority ?? '',
          })}>
            Save status
          </button>
        </div>
      ))}
      <button onClick={() => void live.signOut()}>Sign out dashboard</button>
    </div>
  );
}

const session = { user: { id: 'user-1', email: 'test@example.com' } };

beforeEach(() => {
  mocks.roles = [];
  mocks.callback = null;
  mocks.requestRead.mockClear();
  mocks.logout.mockReset();
  mocks.logout.mockResolvedValue({ error: null });
  mocks.rpc.mockReset();
  mocks.rpc.mockResolvedValue({ data: null, error: null });
});

describe('ResQ access boundary', () => {
  it('only allows active officer/admin roles', () => {
    expect(canUseCommandCentre([{ role: 'officer', active: true }])).toBe(true);
    expect(canUseCommandCentre([{ role: 'admin', active: false }])).toBe(false);
    expect(canUseCommandCentre([{ role: 'volunteer', active: true }])).toBe(false);
  });

  it('does not read requests before login or for an unapproved account', async () => {
    render(<ResQConnection><TestDashboard /></ResQConnection>);
    expect(await screen.findByText('Officer sign in')).toBeInTheDocument();
    expect(mocks.requestRead).not.toHaveBeenCalled();
    act(() => mocks.callback?.('SIGNED_IN', session));
    expect(await screen.findByText('Login successful — officer access pending')).toBeInTheDocument();
    expect(mocks.requestRead).not.toHaveBeenCalled();
    expect(screen.queryByText('Live command dashboard')).not.toBeInTheDocument();
  });

  it('loads permitted records for an officer and removes them on sign-out', async () => {
    mocks.roles = [{ role: 'officer', active: true }];
    render(<ResQConnection><TestDashboard /></ResQConnection>);
    act(() => mocks.callback?.('SIGNED_IN', session));
    expect(await screen.findByText('Test rescue report')).toBeInTheDocument();
    expect(screen.getByText('Officer priority: Not reviewed')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Sign out dashboard'));
    await waitFor(() => expect(screen.queryByText('Test rescue report')).not.toBeInTheDocument());
    expect(await screen.findByText('Officer sign in')).toBeInTheDocument();
  });

  it('keeps the loaded queue when the auth client re-emits the same session', async () => {
    mocks.roles = [{ role: 'officer', active: true }];
    render(<ResQConnection><TestDashboard /></ResQConnection>);
    act(() => mocks.callback?.('SIGNED_IN', session));
    expect(await screen.findByText('Test rescue report')).toBeInTheDocument();
    act(() => mocks.callback?.('SIGNED_IN', session));
    expect(screen.getByText('Test rescue report')).toBeInTheDocument();
    expect(screen.queryByText('Checking access and loading requests…')).not.toBeInTheDocument();
  });

  it('accepts a request through the dedicated backend RPC and updates the dashboard', async () => {
    mocks.roles = [{ role: 'officer', active: true }];
    mocks.rpc.mockResolvedValue({
      data: {
        ...row,
        status: 'verified',
        verification: 'verified',
        operational_priority: 'high',
        accepted_at: '2026-01-01T00:05:00Z',
        accepted_by: 'user-1',
      },
      error: null,
    });
    render(<ResQConnection><TestDashboard /></ResQConnection>);
    act(() => mocks.callback?.('SIGNED_IN', session));
    await screen.findByText('Awaiting acceptance');
    fireEvent.click(screen.getByText('Accept request'));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('resq_flow_accept_request', {
      p_request_id: '1',
      p_operational_priority: null,
    }));
    expect(await screen.findByText('Accepted in Supabase')).toBeInTheDocument();
  });

  it('sends only changed officer fields to the update RPC', async () => {
    mocks.roles = [{ role: 'officer', active: true }];
    mocks.rpc.mockResolvedValue({ data: { ...row, status: 'verified' }, error: null });
    render(<ResQConnection><TestDashboard /></ResQConnection>);
    act(() => mocks.callback?.('SIGNED_IN', session));
    await screen.findByText('Test rescue report');
    fireEvent.click(screen.getByText('Save status'));
    await waitFor(() => expect(mocks.rpc).toHaveBeenCalledWith('resq_flow_update_request', {
      p_request_id: '1',
      p_status: 'verified',
      p_verification: null,
      p_operational_priority: null,
      p_priority_cleared: false,
    }));
  });
});
