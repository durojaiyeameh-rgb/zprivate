'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { ClaimStrip } from '@/components/ClaimStrip';

interface Card { username: string; displayName: string; bio: string; tags: string[]; openMessages: boolean }

/** Only creators who were verified as adults and chose to be listed appear here. Nobody is pre-filled, invented or listed by anyone else. */
export function CreatorDirectory() {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [q, setQ] = useState('');
  useEffect(() => { let live = true; api<Card[]>('/creators/directory').then((r) => live && setCards(r)).catch(() => live && setCards([])); return () => { live = false; }; }, []);
  const shown = (cards ?? []).filter((c) => `${c.displayName} ${c.username} ${c.tags.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <>
      <p className="eyebrow">Directory · 18+ only</p>
      <h1 className="mt-3 font-display text-4xl">Creators on ZEITGEIST PRIVATE</h1>
      <p className="mt-3 max-w-2xl text-sm text-ivory-300">Every creator here has been age- and identity-verified by a person and has chosen to be listed. Legal names are never shown.</p>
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
      {cards && cards.length === 0 && <p className="mt-8 max-w-xl rounded-md border border-ink-600 bg-ink-900 p-4 text-sm text-ivory-200">No creators have been listed yet. Creators appear here only after they claim their page, are verified and choose to be listed.</p>}
      <ClaimStrip />
    </>
  );
}
