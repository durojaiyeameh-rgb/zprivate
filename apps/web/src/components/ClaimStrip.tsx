'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** List your page with an email address only. A link goes to that address; opening it claims the page. No people are shown or implied. */
export function ClaimStrip() {
  const [email, setEmail] = useState('');
  const [trap, setTrap] = useState('');
  const [counts, setCounts] = useState<{ invited: number; claimed: number } | null>(null);
  useEffect(() => { let live = true; api<{ invited: number; claimed: number }>('/creators/invited').then((r) => live && setCounts(r)).catch(() => {}); return () => { live = false; }; }, []);
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState('busy');
    try {
      await api('/listings/request', { method: 'POST', body: JSON.stringify({ email, website: trap || undefined }) });
      setState('sent');
    } catch { setState('error'); }
  }
  return (
    <section aria-labelledby="claim" className="container-page py-16 sm:py-20">
      <p className="eyebrow">For creators</p>
      <h2 id="claim" className="mt-3 text-3xl">List your page. Claim it with your email.</h2>
      {counts && counts.invited > 0 && <p className="mt-3 inline-block rounded-full border border-champagne-500/50 px-4 py-1.5 text-sm text-champagne-300">Creators joining now: {counts.invited} invited{counts.claimed > 0 ? `, ${counts.claimed} have claimed their page` : ''}. Claim yours to be listed in the directory as one of the first.</p>}
      <p className="mt-3 max-w-2xl text-sm text-ivory-300">Enter your email and nothing else. We send a link to that address; opening it confirms the address is yours and claims your page. You then create your account and are verified as an adult by a person before anything goes live. For people aged 18 and over.</p>
      {state === 'sent' ? (
        <p role="status" className="mt-6 max-w-xl rounded-md border border-ink-600 bg-ink-900 p-4 text-sm text-ivory-200">If that address can be listed, a link is on its way. Check your inbox (and spam). It works for 7 days.</p>
      ) : (
        <form onSubmit={submit} className="mt-6 flex max-w-xl flex-col gap-3 sm:flex-row">
          <label className="sr-only" htmlFor="claim-email">Email address</label>
          <input id="claim-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" className="min-h-12 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100" />
          <input type="text" name="website" tabIndex={-1} autoComplete="off" aria-hidden value={trap} onChange={(e) => setTrap(e.target.value)} className="absolute -left-[9999px] h-0 w-0 opacity-0" />
          <button type="submit" disabled={state === 'busy'} className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-md bg-champagne-400 px-6 font-medium text-ink-950 hover:bg-champagne-300 disabled:opacity-60">{state === 'busy' ? 'Sending…' : 'Send my claim link'}</button>
        </form>
      )}
      <p className="mt-4 text-sm"><a href="/creators/directory/" className="text-champagne-400 underline">Browse the creator directory</a></p>
      {state === 'error' && <p role="alert" className="mt-3 text-sm text-red-300">That did not go through. Check the address and try again.</p>}
    </section>
  );
}
