'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card, Notice, TextField } from '@/components/ui';
import { api, setCsrfToken } from '@/lib/api';
import { errMsg } from '@/lib/use-api';
import { CopyButton } from './bits';
import { useMe } from './Gate';

const post = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const STAFF = ['MODERATOR', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'SUPER_ADMIN'];

function useForm() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [ok, setOk] = useState<string>();
  async function run(fn: () => Promise<string | void>) {
    if (busy) return;
    setBusy(true); setError(undefined); setOk(undefined);
    try { const m = await fn(); if (m) setOk(m); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  }
  return { busy, error, ok, run };
}

function ProfileCard() {
  const me = useMe()!;
  const [name, setName] = useState(me.user.displayName ?? '');
  const f = useForm();
  const submit = (e: FormEvent) => { e.preventDefault(); void f.run(async () => { const r = await post<{ displayName: string }>('/account/profile', { displayName: name }); setName(r.displayName); return 'Saved.'; }); };
  return (
    <Card className="space-y-4 p-5">
      <h2 className="font-display text-xl">Profile</h2>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {f.error && <Notice tone="danger">{f.error}</Notice>}
        {f.ok && <Notice tone="success">{f.ok}</Notice>}
        <TextField label="Display name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} hint="Shown to creators and members. Not your legal name." />
        <div><p className="text-sm text-ivory-400">Email</p><p className="text-ivory-100">{me.user.email}</p></div>
        <Button type="submit" loading={f.busy} disabled={!name.trim() || name.trim() === (me.user.displayName ?? '')}>Save changes</Button>
      </form>
    </Card>
  );
}

function MfaCard() {
  const me = useMe()!;
  const staff = me.user.roles.some((r) => STAFF.includes(r));
  const [enabled, setEnabled] = useState(me.user.mfaEnabled);
  const [setup, setSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const [pw, setPw] = useState('');
  const [offCode, setOffCode] = useState('');
  const [disabling, setDisabling] = useState(false);
  const f = useForm();
  return (
    <Card className="space-y-4 p-5">
      <div className="flex items-center justify-between"><h2 className="font-display text-xl">Two-step sign-in</h2><span className="text-sm text-ivory-300">{enabled ? 'On' : 'Off'}</span></div>
      {staff && !enabled && <Notice tone="warning" title="Required for staff">Turn this on before using the admin tools. Finance, identity and moderation actions need it.</Notice>}
      {f.error && <Notice tone="danger">{f.error}</Notice>}
      {codes && (
        <Notice tone="success" title="Two-step sign-in is on. Save these recovery codes now.">
          <p className="text-sm">Each code works once if you lose your authenticator. They are shown only this time.</p>
          <ul className="mt-3 grid grid-cols-2 gap-2 font-mono text-sm">{codes.map((c) => <li key={c}>{c}</li>)}</ul>
          <div className="mt-3"><CopyButton text={codes.join('\n')} label="recovery codes" /></div>
        </Notice>
      )}
      {!enabled && !setup && <Button loading={f.busy} onClick={() => f.run(async () => { setSetup(await post('/auth/mfa/setup')); })}>Turn on two-step sign-in</Button>}
      {!enabled && setup && (
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void f.run(async () => { const r = await post<{ recoveryCodes: string[] }>('/auth/mfa/confirm', { code: code.replace(/\s+/g, '') }); setCodes(r.recoveryCodes); setEnabled(true); setSetup(null); setCode(''); }); }}>
          <p className="text-sm text-ivory-300">Add this account to an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password…). On your phone, tap the button; on a computer, enter the key by hand.</p>
          <a href={setup.otpauthUri} className="inline-flex min-h-11 items-center rounded-md border border-ink-600 bg-ink-800 px-4 text-sm text-ivory-100 hover:border-ivory-400">Open in authenticator app</a>
          <div className="flex flex-wrap items-center gap-3"><code className="rounded bg-ink-800 px-2 py-1 text-sm tracking-wider">{setup.secret}</code><CopyButton text={setup.secret} label="setup key" /></div>
          <TextField label="6-digit code from the app" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required />
          <Button type="submit" loading={f.busy} disabled={code.replace(/\s+/g, '').length < 6}>Confirm and turn on</Button>
        </form>
      )}
      {enabled && !staff && !disabling && <Button variant="secondary" onClick={() => setDisabling(true)}>Turn off…</Button>}
      {enabled && !staff && disabling && (
        <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void f.run(async () => { await post('/auth/mfa/disable', { password: pw, code: offCode.replace(/\s+/g, '') }); setEnabled(false); setDisabling(false); setPw(''); setOffCode(''); setCodes(null); return 'Two-step sign-in is off.'; }); }}>
          <TextField label="Password" type="password" autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} required />
          <TextField label="Code from your app" inputMode="numeric" value={offCode} onChange={(e) => setOffCode(e.target.value)} required />
          <div className="flex gap-2"><Button type="submit" variant="danger" loading={f.busy}>Turn off</Button><Button type="button" variant="ghost" onClick={() => setDisabling(false)}>Cancel</Button></div>
        </form>
      )}
      {f.ok && <Notice tone="success">{f.ok}</Notice>}
      {enabled && staff && <p className="text-sm text-ivory-400">Staff accounts keep two-step sign-in on.</p>}
    </Card>
  );
}

function PasswordCard() {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const f = useForm();
  return (
    <Card className="space-y-4 p-5">
      <h2 className="font-display text-xl">Change password</h2>
      <form className="space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void f.run(async () => { await post('/auth/change-password', { currentPassword: cur, newPassword: next }); setCur(''); setNext(''); return 'Password changed. Your other devices were signed out.'; }); }}>
        {f.error && <Notice tone="danger">{f.error}</Notice>}
        {f.ok && <Notice tone="success">{f.ok}</Notice>}
        <TextField label="Current password" type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required />
        <TextField label="New password" type="password" autoComplete="new-password" hint="At least 10 characters." value={next} onChange={(e) => setNext(e.target.value)} required />
        <Button type="submit" loading={f.busy} disabled={!cur || next.length < 10}>Change password</Button>
      </form>
    </Card>
  );
}

function LinksCard() {
  const me = useMe()!;
  const staff = me.user.roles.some((r) => STAFF.includes(r));
  const approved = me.user.creatorStatus === 'APPROVED';
  const groups: Array<[string, Array<[string, string]>]> = [];
  if (staff) groups.push(['Admin', [['Creator & identity reviews', '/admin/creators'], ['Moderation', '/admin/moderation'], ['Finance', '/admin/finance'], ['Creator leads', '/admin/leads']]]);
  groups.push(approved
    ? ['Creator studio', [['Content', '/studio/content'], ['Membership tiers', '/studio/tiers'], ['Earnings & payouts', '/studio/earnings']]]
    : ['Become a creator', [[me.user.creatorStatus ? 'Continue your application' : 'Apply as a creator', '/studio/apply']]]);
  groups.push(['Member', [['Discover', '/discover'], ['Memberships & payments', '/billing']]]);
  return (
    <Card className="space-y-5 p-5">
      <h2 className="font-display text-xl">Where to go</h2>
      {groups.map(([title, links]) => (
        <div key={title}><p className="eyebrow">{title}</p>
          <ul className="mt-2 flex flex-wrap gap-2">{links.map(([label, href]) => <li key={href}><Link href={href} className="inline-flex min-h-11 items-center rounded-md border border-ink-600 bg-ink-800 px-4 text-sm text-ivory-100 hover:border-ivory-400">{label}</Link></li>)}</ul></div>
      ))}
    </Card>
  );
}

export function AccountPage() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  async function signOut() { setBusy(true); try { await post('/auth/logout'); } finally { setCsrfToken(null); router.push('/login/'); } }
  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <LinksCard />
      <ProfileCard />
      <MfaCard />
      <PasswordCard />
      <Button variant="secondary" onClick={signOut} loading={busy}>Sign out</Button>
    </div>
  );
}
