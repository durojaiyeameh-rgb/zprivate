'use client';
import { useEffect, useState } from 'react';
import { SampleStrip } from '@/components/SampleStrip';
import { api } from '@/lib/api';
import { SiteText } from '@/lib/site-texts';

interface Card { username: string; displayName: string; bio: string; tags: string[] }
interface Stats { members: number; creators: number; messages: number; conversations: number }

/** A number is shown only once it is large enough to mean something. Below this it is simply left out; nothing is ever padded or invented. */
export const MIN_STAT = 25;
const fmt = (n: number) => n.toLocaleString('en-NG');

/** "Where people connect": real community numbers (from the database, same for everyone) and real creators who opted in. */
export function FeaturedCreators() {
  const [cards, setCards] = useState<Card[] | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    let live = true;
    api<Card[]>('/creators/featured?n=6').then((r) => live && setCards(r)).catch(() => live && setCards([]));
    api<Stats>('/platform/stats').then((r) => live && setStats(r)).catch(() => {});
    return () => { live = false; };
  }, []);
  const shown = stats ? ([['members', 'members', stats.members], ['creators', 'verified creators', stats.creators], ['messages', 'messages sent', stats.messages]] as const).filter(([, , n]) => n >= MIN_STAT) : [];
  const noReal = cards !== null && cards.length === 0;
  return (
    <>
    <section aria-labelledby="connect" className="container-page pb-16">
      <p className="eyebrow">A place to connect</p>
      <h2 id="connect" className="mt-2 font-display text-3xl">Where members and creators meet</h2>
      <p className="mt-3 max-w-2xl text-sm text-ivory-300">Follow creators you like, join their memberships and message them directly. Creators answer their own members, in their own time.</p>
      {shown.length > 0 && (
        <dl className="mt-6 grid max-w-2xl grid-cols-2 gap-px overflow-hidden rounded-lg border border-ink-700 bg-ink-700 sm:grid-cols-3">
          {shown.map(([k, label, n]) => (<div key={k} className="bg-ink-900 p-5"><dd className="font-display text-3xl text-champagne-400">{fmt(n)}</dd><dt className="mt-1 text-xs text-ivory-400">{label}</dt></div>))}
        </dl>
      )}
      {cards && cards.length > 0 && (
        <>
          <ul className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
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
          <p className="mt-4 text-xs text-ivory-500"><SiteText k="featuredNote" /></p>
        </>
      )}
      <div className="mt-8 flex flex-wrap gap-3">
        <a href="/register/" className="inline-flex min-h-11 items-center rounded-md bg-champagne-400 px-5 font-medium text-ink-950 hover:bg-champagne-300">Join and connect</a>
        <a href="/creators/" className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-5 font-medium text-ivory-100 hover:border-champagne-400">Open your own page</a>
      </div>
    </section>
    {noReal && <SampleStrip />}
    </>
  );
}
