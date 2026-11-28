'use client';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { ApiError, NetworkError, api } from './api';
import { Button, Dialog, TextField } from '@/components/ui';

export function errMsg(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  if (e instanceof NetworkError) return 'You appear to be offline. Check your connection and try again.';
  return 'Something went wrong. Please try again.';
}

export interface Loaded<T> { data: T | null; error: unknown; loading: boolean; reload: () => void }

/** GET a path on mount (and on reload). `null` path = do not load. */
export function useLoad<T>(path: string | null): Loaded<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(path !== null);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  useEffect(() => {
    if (path === null) return;
    const mine = ++seq.current;
    setLoading(true);
    api<T>(path).then(
      (d) => { if (mine === seq.current) { setData(d); setError(null); setLoading(false); } },
      (e) => { if (mine === seq.current) { setError(e); setLoading(false); } },
    );
  }, [path, tick]);
  return { data, error, loading, reload: useCallback(() => setTick((t) => t + 1), []) };
}

/**
 * Runs mutations with a busy flag and an error message. If the API asks for a fresh authentication code
 * (privileged staff actions), it shows the code prompt and then retries the same action once.
 */
export function useAction() {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<null | (() => Promise<void>)>(null);

  const run = useCallback(async <T,>(key: string, fn: () => Promise<T>, onDone?: (r: T) => void) => {
    setBusy(key); setError(null);
    const attempt = async () => {
      try { const r = await fn(); onDone?.(r); }
      catch (e) {
        if (e instanceof ApiError && e.code === 'STEP_UP_REQUIRED') { setRetry(() => attempt); return; }
        setError(errMsg(e));
      }
    };
    try { await attempt(); } finally { setBusy(null); }
  }, []);

  const stepUp: ReactNode = retry ? <StepUpDialog onCancel={() => setRetry(null)} onVerified={async () => { const r = retry; setRetry(null); await r(); }} /> : null;
  return { busy, error, setError, run, stepUp };
}

function StepUpDialog({ onVerified, onCancel }: { onVerified: () => Promise<void>; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await api('/auth/mfa/verify', { method: 'POST', body: JSON.stringify({ code: code.trim() }) }); await onVerified(); }
    catch (x) { setErr(errMsg(x)); } finally { setBusy(false); }
  }
  return (
    <Dialog open onClose={onCancel} title="Confirm it’s you">
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-ivory-300">This action needs a fresh authentication code from your authenticator app.</p>
        <TextField label="Authentication code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} error={err ?? undefined} required />
        <div className="flex gap-3"><Button type="submit" loading={busy}>Confirm</Button><Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button></div>
      </form>
    </Dialog>
  );
}
