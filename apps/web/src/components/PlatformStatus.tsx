'use client';
import { useCallback, useEffect, useState } from 'react';
import { Badge, Button, Card, Notice, Skeleton } from '@/components/ui';
import { ApiError, NetworkError, api } from '@/lib/api';

interface Status {
  transactionsEnabled: boolean;
  restrictedContentEnabled: boolean;
  explicitContentEnabled: boolean;
  currency: string;
}

type State = { kind: 'loading' } | { kind: 'ok'; data: Status } | { kind: 'error'; message: string };

/** Live capability flags from the API. Closed gates are shown honestly — nothing is simulated. */
export function PlatformStatus() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    try {
      setState({ kind: 'ok', data: await api<Status>('/platform/status') });
    } catch (e) {
      setState({
        kind: 'error',
        message: e instanceof NetworkError ? 'We couldn’t reach the platform. Check your connection and try again.' : e instanceof ApiError ? `The platform returned an error (${e.code}).` : 'Something went wrong.',
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === 'loading')
    return (
      <Card aria-busy="true" aria-label="Loading platform status" className="space-y-3">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </Card>
    );

  if (state.kind === 'error')
    return (
      <Notice tone="danger" title="Status unavailable" action={<Button size="sm" variant="secondary" onClick={() => void load()}>Retry</Button>}>
        {state.message}
      </Notice>
    );

  const rows: Array<[string, boolean, string]> = [
    ['Payments & memberships', state.data.transactionsEnabled, 'Opens only after a licensed provider approves this business model.'],
    ['Restricted adult content', state.data.restrictedContentEnabled, 'Opens only with explicit legal approval.'],
    ['Explicit content', state.data.explicitContentEnabled, 'Separately gated; requires legal approval.'],
  ];
  return (
    <Card className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="font-display text-lg">Platform readiness</h3>
        <Badge tone="metal">{state.data.currency}</Badge>
      </div>
      <ul className="divide-y divide-ink-700">
        {rows.map(([label, on, note]) => (
          <li key={label} className="flex items-start justify-between gap-4 py-3">
            <div>
              <p className="text-sm font-medium text-ivory-100">{label}</p>
              <p className="text-xs text-ivory-400">{note}</p>
            </div>
            <Badge tone={on ? 'success' : 'warning'}>{on ? 'Enabled' : 'Not yet enabled'}</Badge>
          </li>
        ))}
      </ul>
    </Card>
  );
}
