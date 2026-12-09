'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ClaimStrip } from '@/components/ClaimStrip';

interface Card { username: string; displayName: string; bio: string; tags: string[]; openMessages: boolean }
type Waiting = Omit<Card, 'openMessages'>;

/** A page we listed with the person's agreement. Not yet claimed or verified: the button mails a claim link to the address we hold, never shown here. */
function WaitingCard({ c }: { c: Waiting }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  async function claim() {
    setState('busy');
    try { await api('/listings/claim-request', { method: 'POST', body: JSON.stringify({ username: c.username }) }); setState('sent'); } catch { setState('error'); }
  }
  return (
    <li className="flex h-full flex-col rounded-lg border border-dashed border-ink-600 bg-ink-900 p-5">
      <a href={`/u/${c.username}/`} className="font-display text-lg leading-tight hover:text-champagne-300">{c.displayName}</a>
      <p className="text-xs text-ivory-400">@{c.username} · not yet claimed</p>
      {c.bio && <p className="mt-3 text-sm text-ivory-300">{c.bio}</p>}
      {c.tags.length > 0 && <p className="mt-3 text-xs text-ivory-400">{c.tags.map((t) => `#${t}`).join('  ')}</p>}
      <div className="mt-auto pt-4">
        {state === 'sent' ? <p role="status" className="text-sm text-ivory-200">We emailed a claim link to the address we hold for this page. Check your inbox.</p>
          : <button type="button" onClick={claim} disabled={state === 'busy'} className="min-h-11 rounded-md bg-champagne-400 px-4 text-sm font-medium text-ink-950 hover:bg-champagne-300 disabled:opacity-60">{state === 'busy' ? 'Sending…' : 'This is me: claim this page'}</button>}
        {state === 'error' && <p role="alert" className="mt-2 text-sm text-ivory-300">Something went wrong. Try again in a moment.</p>}
      </div>
    </li>
  );
}

/** Only creators who were verified as adults and chose to be listed appear here. Nobody is pre-filled, invented or listed by anyone else. */
export function CreatorDirectory() {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [q, setQ] = useState('');
  useEffect(() => { let live = true; api<Waiting[]>('/listings/unclaimed').then((r) => live && setWaiting(r)).catch(() => undefined); return () => { live = false; }; }, []);
  useEffect(() => { let live = true; api<Card[]>('/creators/directory').then((r) => live && setCards(r)).catch(() => live && setCards([])); return () => { live = false; }; }, []);
  const shown = (cards ?? []).filter((c) => `${c.displayName} ${c.username} ${c.tags.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <p className="eyebrow">Directory · 18+ only</p>
      <h1 className="mt-3 font-display text-4xl">Creators on ZEITGEIST PRIVATE</h1>
      <p className="mt-3 max-w-2xl text-sm text-ivory-300">Every creator here has been age- and identity-verified by a person and has chosen to be listed. Legal names are never shown.</p>
      <p className="mt-5 max-w-2xl rounded-md border border-champagne-500/40 bg-ink-900 p-4 text-sm text-ivory-200">Creators are joining now. Pages marked &ldquo;not yet claimed&rdquo; are waiting for their owner and are not verified. Once a creator claims their page and is verified as an adult, it becomes a verified listing. <a href="#claim" className="text-champagne-400 underline">Claim your page</a> to be one of the first.</p>
      {cards && cards.length > 0 && (
        <>
          <label className="sr-only" htmlFor="dir-q">Search creators</label>
          <input id="dir-q" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or tag" className="mt-6 min-h-11 w-full max-w-md rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100" />
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((c) => (
              <li key={c.username}>
                <a href={`/u/${c.username}/`} className="block h-full rounded-lg border border-ink-700 bg-ink-900 p-5 hover:border-champagne-500/60">
                  <p className="font-display text-lg leading-tight">{c.displayName}</p>
                  <p className="text-xs text-ivory-400">@{c.username}</p>
                  <p className="mt-3 text-sm text-ivory-300">{c.bio}</p>
                  {c.openMessages && <p className="mt-3 text-xs text-champagne-400">Open to messages from members</p>}
                  {c.tags.length > 0 && <p className="mt-3 text-xs text-ivory-400">{c.tags.map((t) => `#${t}`).join('  ')}</p>}
                </a>
              </li>
            ))}
          </ul>
        </>
      )}
      {cards && cards.length === 0 && waiting.length === 0 && <p className="mt-8 max-w-xl rounded-md border border-ink-600 bg-ink-900 p-4 text-sm text-ivory-200">No creators have been listed yet. Creators appear here only after they claim their page, are verified and choose to be listed.</p>}
      {waiting.length > 0 && (
        <section className="mt-12" aria-labelledby="waiting-h">
          <h2 id="waiting-h" className="font-display text-2xl">Pages waiting to be claimed</h2>
          <p className="mt-2 max-w-2xl text-sm text-ivory-300">These creators agreed to be listed. They have not yet confirmed their email or been verified as adults, so nothing here is a live creator page. If one is yours, claim it: we email a link to the address we hold, you create your account, and after a person checks you are 18 or over you can edit your page yourself. If you would rather not be listed, write to circle@zeitgeist.ng and it comes down.</p>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{waiting.map((c) => <WaitingCard key={c.username} c={c} />)}</ul>
        </section>)}
      <ClaimStrip />
    </>
  );
}
