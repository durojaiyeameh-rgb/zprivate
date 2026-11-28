'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { Button, Notice, TextField } from '@/components/ui';
import { ApiError, NetworkError, api } from '@/lib/api';

const naira = (kobo: number) => '₦' + Math.round(kobo / 100).toLocaleString('en-NG');
const COMMISSION_BPS = 1500; // matches PLATFORM_COMMISSION_BPS on the server

/** Plain arithmetic, labelled as an illustration. No earnings are implied or promised. */
export function EarningsCalculator() {
  const [members, setMembers] = useState(100);
  const [price, setPrice] = useState(5000);
  const gross = Math.max(0, members) * Math.max(0, price) * 100;
  const fee = Math.floor((gross * COMMISSION_BPS) / 10_000);
  const net = gross - fee;
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900 p-6">
      <p className="eyebrow">Earnings calculator</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <TextField label="Paying members" type="number" inputMode="numeric" min={0} max={100000} value={members} onChange={(e) => setMembers(Math.min(100000, Math.max(0, Number(e.target.value) || 0)))} />
        <TextField label="Monthly price (₦)" type="number" inputMode="numeric" min={500} max={1000000} value={price} onChange={(e) => setPrice(Math.min(1_000_000, Math.max(0, Number(e.target.value) || 0)))} />
      </div>
      <dl className="mt-6 space-y-2 text-sm">
        <div className="flex justify-between"><dt className="text-ivory-300">Members pay</dt><dd className="text-ivory-100">{naira(gross)} / month</dd></div>
        <div className="flex justify-between"><dt className="text-ivory-300">Platform commission (15%)</dt><dd className="text-ivory-100">− {naira(fee)}</dd></div>
        <div className="flex justify-between border-t border-ink-700 pt-2 text-base"><dt className="text-ivory-50">You keep</dt><dd className="font-display text-xl text-champagne-400">{naira(net)} / month</dd></div>
      </dl>
      <p className="mt-4 text-xs text-ivory-400">An illustration of the arithmetic only, not a forecast or a promise of earnings. Results depend entirely on your audience and what you publish. Payouts start at ₦100,000.</p>
    </div>
  );
}

const AUDIENCES = [
  ['', 'Prefer not to say'],
  ['UNDER_1K', 'Under 1,000'],
  ['1K_10K', '1,000 – 10,000'],
  ['10K_100K', '10,000 – 100,000'],
  ['OVER_100K', 'Over 100,000'],
] as const;

export function LeadForm() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [handle, setHandle] = useState('');
  const [audience, setAudience] = useState('');
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot — real people never see or fill this
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await api('/leads/creators', { method: 'POST', body: JSON.stringify({ name, email, handle, audienceSize: audience, consent, website, source: 'creators-page' }) });
      setDone(true);
    } catch (err) {
      setError(err instanceof NetworkError ? 'We couldn’t reach the server. Check your connection and try again.' : err instanceof ApiError && err.status === 429 ? 'Too many attempts. Please try again in a little while.' : err instanceof ApiError ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  if (done)
    return (
      <Notice tone="success" title="Thank you — we’ve got your details">
        We’ll be in touch from circle@zeitgeist.ng. You don’t have to wait: <Link href="/register/" className="text-champagne-400 underline">create your account</Link> and start your creator application now.
      </Notice>
    );
  return (
    <form onSubmit={submit} className="space-y-5" noValidate>
      {error && <Notice tone="danger">{error}</Notice>}
      <TextField label="Your name or stage name" required autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      <TextField label="Email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      <TextField label="Where we can find your work" hint="Instagram, X, TikTok, a link — optional" value={handle} onChange={(e) => setHandle(e.target.value)} maxLength={80} />
      <div className="space-y-1.5">
        <label htmlFor="aud" className="block text-sm font-medium text-ivory-200">Audience size (optional)</label>
        <select id="aud" value={audience} onChange={(e) => setAudience(e.target.value)} className="min-h-11 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100">
          {AUDIENCES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </div>
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>Leave this empty<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
      </div>
      <label className="flex items-start gap-3 text-sm text-ivory-300">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>I’m 18 or older and happy to be contacted about creating on ZEITGEIST PRIVATE. See the <a href="/legal/privacy/" target="_blank" rel="noopener" className="text-champagne-400 underline">Privacy Policy</a>.</span>
      </label>
      <Button type="submit" size="lg" loading={busy} disabled={!consent || !name || !email} className="w-full">Send my details</Button>
    </form>
  );
}
