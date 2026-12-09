'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, Notice, Spinner, TextField } from '@/components/ui';
import { ApiError, NetworkError, api, setCsrfToken } from '@/lib/api';

/** Open by default; set NEXT_PUBLIC_REGISTRATION_OPEN=false at build time to hide the form. */
export const REGISTRATION_OPEN = process.env.NEXT_PUBLIC_REGISTRATION_OPEN !== 'false';

function messageFor(e: unknown): string {
  if (e instanceof NetworkError) return 'You appear to be offline. Check your connection and try again.';
  if (e instanceof ApiError) {
    if (e.code === 'EMAIL_NOT_CONFIGURED' || e.code === 'REGISTRATION_CLOSED') return 'Sign-up is temporarily unavailable. Email circle@zeitgeist.ng and we will get you started.';
    if (e.code === 'VALIDATION_FAILED') return 'Please check the details you entered.';
    if (e.status === 429) return 'Too many attempts. Please wait a while and try again.';
    return e.message;
  }
  return 'Something went wrong. Please try again.';
}

function useSubmit<T>(fn: () => Promise<T>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  async function run(e: FormEvent): Promise<T | undefined> {
    e.preventDefault();
    if (busy) return undefined;
    setBusy(true);
    setError(undefined);
    try {
      return await fn();
    } catch (err) {
      setError(messageFor(err));
      return undefined;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run, setError };
}

export function RegisterForm() {
  const [email, setEmail] = useState('');
  useEffect(() => { const e = new URLSearchParams(window.location.search).get('email'); if (e) setEmail(e); }, []);
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [age, setAge] = useState(false);
  const [terms, setTerms] = useState(false);
  const [done, setDone] = useState(false);
  const { busy, error, run } = useSubmit(async () => {
    await api('/auth/register', { method: 'POST', body: JSON.stringify({ email, password, displayName, ageConfirmed: age, acceptTerms: terms, referralCode: new URLSearchParams(window.location.search).get('ref') || undefined }) });
    setDone(true);
  });
  if (!REGISTRATION_OPEN)
    return <Notice tone="info" title="Join the list">Email <a href="mailto:circle@zeitgeist.ng" className="text-champagne-400 hover:underline">circle@zeitgeist.ng</a> and we will set up your account.</Notice>;
  if (done) return <Notice tone="success" title="Check your email">If the address can be used, we have sent a verification link. It expires in 24 hours.</Notice>;
  return (
    <form onSubmit={run} className="space-y-5" noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      <Notice tone="info" title="Invite friends, earn ₦100">When a friend joins with your link and follows a creator within 24 hours of signing up, we credit ₦100 to you. Your invite link is on the Community page after you sign in. About seven hours after you join, we also email you a short story and the full rules.</Notice>
      <TextField label="Display name" required autoComplete="nickname" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      <TextField label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <TextField label="Password" type="password" required autoComplete="new-password" hint="At least 10 characters. A long passphrase is best." value={password} onChange={(e) => setPassword(e.target.value)} />
      <label className="flex items-start gap-3 text-sm text-ivory-200">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={age} onChange={(e) => setAge(e.target.checked)} /> I am 18 or older.
      </label>
      <label className="flex items-start gap-3 text-sm text-ivory-200">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={terms} onChange={(e) => setTerms(e.target.checked)} /> I accept the <a href="/legal/terms/" target="_blank" rel="noopener" className="text-champagne-400 underline">Terms of Service</a> and <a href="/legal/privacy/" target="_blank" rel="noopener" className="text-champagne-400 underline">Privacy Policy</a>.
      </label>
      <Button type="submit" loading={busy} disabled={!age || !terms} className="w-full">Create account</Button>
    </form>
  );
}

export function LoginForm() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [needsCode, setNeedsCode] = useState(false);
  const [code, setCode] = useState('');
  const { busy, error, run } = useSubmit(async () => {
    if (needsCode) {
      await api('/auth/mfa/verify', { method: 'POST', body: JSON.stringify({ code }) });
      router.push('/feed');
      return;
    }
    const r = await api<{ csrfToken: string; mfaRequired: boolean }>('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
    setCsrfToken(r.csrfToken);
    if (r.mfaRequired) setNeedsCode(true);
    else router.push('/feed');
  });
  return (
    <form onSubmit={run} className="space-y-5" noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      {needsCode ? (
        <TextField label="Authentication or recovery code" required inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} />
      ) : (
        <>
          <TextField label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <TextField label="Password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </>
      )}
      <Button type="submit" loading={busy} className="w-full">{needsCode ? 'Verify' : 'Sign in'}</Button>
      {!needsCode && <p className="text-sm"><Link href="/forgot-password" className="text-champagne-400 underline-offset-4 hover:underline">Forgot your password?</Link></p>}
    </form>
  );
}

export function ForgotForm() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run } = useSubmit(async () => {
    await api('/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) });
    setDone(true);
  });
  if (done) return <Notice tone="success" title="Check your email">If an account exists for that address, a reset link is on its way. It expires in 30 minutes.</Notice>;
  return (
    <form onSubmit={run} className="space-y-5" noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      <TextField label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <Button type="submit" loading={busy} className="w-full">Send reset link</Button>
    </form>
  );
}

export function ResetForm() {
  const token = useSearchParams().get('token') ?? '';
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { busy, error, run } = useSubmit(async () => {
    await api('/auth/reset-password', { method: 'POST', body: JSON.stringify({ token, password }) });
    setDone(true);
  });
  if (!token) return <Notice tone="danger" title="This link is incomplete">Request a new reset link.</Notice>;
  if (done) return <Notice tone="success" title="Password updated">You have been signed out everywhere. You can sign in with your new password.</Notice>;
  return (
    <form onSubmit={run} className="space-y-5" noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      <TextField label="New password" type="password" required autoComplete="new-password" hint="At least 10 characters." value={password} onChange={(e) => setPassword(e.target.value)} />
      <Button type="submit" loading={busy} className="w-full">Set new password</Button>
    </form>
  );
}

export function VerifyEmail() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<'working' | 'ok' | 'bad'>(token ? 'working' : 'bad');
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api('/auth/verify-email', { method: 'POST', body: JSON.stringify({ token }) }).then(() => setState('ok'), () => setState('bad'));
  }, [token]);
  if (state === 'working') return <p className="flex items-center gap-3 text-ivory-300"><Spinner /> Verifying…</p>;
  if (state === 'ok') return <Notice tone="success" title="Email verified">You can now sign in.</Notice>;
  return <Notice tone="danger" title="This link is invalid or has expired">Sign in and request a new verification email.</Notice>;
}

interface SessionInfo { csrfToken: string; mfaRequired: boolean; user: { email: string; displayName: string | null; roles: string[]; mfaEnabled: boolean; creatorStatus: string | null } }

export function AccountPanel() {
  const router = useRouter();
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'anon'>('loading');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<SessionInfo>('/auth/session').then(
      (r) => { setCsrfToken(r.csrfToken); setInfo(r); setState('ready'); },
      () => setState('anon'),
    );
  }, []);
  async function signOut() {
    setBusy(true);
    try { await api('/auth/logout', { method: 'POST' }); } finally { setCsrfToken(null); router.push('/login'); }
  }
  if (state === 'loading') return <p className="flex items-center gap-3 text-ivory-300"><Spinner /> Loading…</p>;
  if (state === 'anon' || !info) return <Notice tone="info" title="You are not signed in" action={<Link href="/login" className="text-champagne-400 hover:underline">Sign in</Link>} />;
  if (info.mfaRequired) return <Notice tone="warning" title="Finish signing in">Enter your authentication code on the sign-in page.</Notice>;
  return (
    <div className="space-y-5">
      <dl className="grid gap-3 rounded-md border border-ink-700 bg-ink-900 p-5 text-sm">
        <div><dt className="text-ivory-400">Name</dt><dd className="text-ivory-100">{info.user.displayName ?? '—'}</dd></div>
        <div><dt className="text-ivory-400">Email</dt><dd className="text-ivory-100">{info.user.email}</dd></div>
        <div><dt className="text-ivory-400">Two-step sign-in</dt><dd className="text-ivory-100">{info.user.mfaEnabled ? 'On' : 'Off'}</dd></div>
      </dl>
      <Button variant="secondary" onClick={signOut} loading={busy}>Sign out</Button>
    </div>
  );
}

/** Test hook: renders the register form exactly as the page does. */
export const RegistrationClosedProbe = RegisterForm;

export function Unsubscribe() {
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'bad'>('idle');
  const go = async () => {
    const q = new URLSearchParams(window.location.search);
    setState('busy');
    try { await api('/email/unsubscribe', { method: 'POST', body: JSON.stringify({ u: q.get('u') ?? '', t: q.get('t') ?? '' }) }); setState('done'); } catch { setState('bad'); }
  };
  if (state === 'done') return <Notice tone="success" title="You are unsubscribed">We will not send you story or tips emails. Account and security emails still arrive.</Notice>;
  return (
    <div className="space-y-4">
      {state === 'bad' && <Notice tone="danger">This link is not valid or has expired. Use the link in your most recent email.</Notice>}
      <p className="text-ivory-200">Stop the story and tips emails from Zeitgeist Private?</p>
      <Button onClick={go} loading={state === 'busy'} className="w-full">Unsubscribe</Button>
    </div>
  );
}
