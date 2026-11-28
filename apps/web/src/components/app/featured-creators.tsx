'use client';
import { useEffect, useState } from 'react';
import { SampleStrip } from '@/components/SampleStrip';
import { api } from '@/lib/api';

interface Card { username: string; displayName: string; bio: string; tags: string[] }

/** Real creators who opted in appear here. Until some have, the nine clearly-labelled sample profiles are shown instead. */
export function FeaturedCreators() {
  const [cards, setCards] = useState<Card[] | null>(null);
  useEffect(() => {
    let live = true;
    api<Card[]>('/creators/featured?n=6').then((r) => live && setCards(r)).catch(() => live && setCards([]));
    return () => { live = false; };
  }, []);
  if (!cards) return null;
  if (!cards.length) return <SampleStrip />;
  return (
    <section aria-labelledby="featured" className="container-page pb-16">
      <p className="eyebrow">Featured creators</p>
      <h2 id="featured" className="mt-2 font-display text-3xl">Meet some of our creators</h2>
      <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => (
          <li key={c.username}>
            <a href={`/u/${c.username}/`} className="block h-full rounded-lg border border-ink-700 bg-ink-900 p-5 transition-colors hover:border-champagne-500/60">
              <div className="flex items-center gap-3">
                <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-full bg-ink-700 font-display text-lg text-champagne-400">{c.displayName.charAt(0)}</span>
                <div><p className="font-display text-lg leading-tight">{c.displayName}</p><p className="text-xs text-ivory-400">@{c.username}</p></div>
              </div>
              <p className="mt-3 text-sm text-ivory-300">{c.bio}</p>
              {c.tags.length > 0 && <p className="mt-3 text-xs text-ivory-400">{c.tags.map((t) => `#${t}`).join('  ')}</p>}
            </a>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-xs text-ivory-500">Everything on Private is for adults aged 18 and over. Creators are identity-verified before they can publish.</p>
    </section>
  );
}
