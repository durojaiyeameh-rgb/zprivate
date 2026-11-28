'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

interface Card { username: string; displayName: string; bio: string; tags: string[]; sample?: boolean }

// Clearly labelled illustrations, used ONLY while no real creator has opted in. They are not accounts and never link anywhere.
const SAMPLES: Card[] = [
  { username: 'amaka_lagos', displayName: 'Amaka L.', bio: 'Weekly lifestyle diaries, behind-the-scenes and monthly live Q&As for members.', tags: ['lifestyle', 'diaries'], sample: true },
  { username: 'tunde_beats', displayName: 'Tunde B.', bio: 'Unreleased beats, stems and studio sessions, first access for subscribers.', tags: ['music', 'studio'], sample: true },
  { username: 'zainab_frames', displayName: 'Zainab F.', bio: 'Tasteful boudoir and portrait sets, shot in Abuja. Members choose the next theme.', tags: ['photography', 'portrait'], sample: true },
  { username: 'kelechi_fit', displayName: 'Kelechi O.', bio: 'Training plans, meal prep and a private community check-in every Sunday.', tags: ['fitness', 'coaching'], sample: true },
  { username: 'ngozi_writes', displayName: 'Ngozi A.', bio: 'Serialised romance fiction, a new chapter every week, early for members.', tags: ['fiction', 'romance'], sample: true },
  { username: 'dami_after_dark', displayName: 'Dami D.', bio: 'Late-night conversations, playlists and members-only voice notes.', tags: ['audio', 'nightlife'], sample: true },
  { username: 'efe_studio', displayName: 'Efe S.', bio: 'Illustrated character art and process videos, with commissions open to top tiers.', tags: ['art', 'illustration'], sample: true },
  { username: 'sade_cooks', displayName: 'Sade R.', bio: 'Home-style Nigerian recipes plus a members-only supper club schedule.', tags: ['food', 'lifestyle'], sample: true },
];
const shuffle = <T,>(a: T[]) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

export function FeaturedCreators() {
  const [cards, setCards] = useState<Card[] | null>(null);
  useEffect(() => {
    let live = true;
    api<Card[]>('/creators/featured?n=6')
      .then((r) => live && setCards(r.length ? r : shuffle(SAMPLES).slice(0, 4)))
      .catch(() => live && setCards(shuffle(SAMPLES).slice(0, 4)));
    return () => { live = false; };
  }, []);
  if (!cards) return null;
  const sample = cards[0]?.sample === true;
  return (
    <section aria-labelledby="featured" className="container-page pb-16">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="eyebrow">{sample ? 'What a creator page looks like' : 'Featured creators'}</p>
          <h2 id="featured" className="mt-2 font-display text-3xl">{sample ? 'Sample profiles' : 'Meet some of our creators'}</h2>
        </div>
        {sample && <p className="max-w-sm text-xs text-ivory-400">Illustrations only. These are not real people or accounts. Real creators appear here once they join and choose to be featured.</p>}
      </div>
      <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((c) => {
          const body = (
            <>
              <div className="flex items-center gap-3">
                <span aria-hidden className="flex h-11 w-11 items-center justify-center rounded-full bg-ink-700 font-display text-lg text-champagne-400">{c.displayName.charAt(0)}</span>
                <div><p className="font-display text-lg leading-tight">{c.displayName}</p><p className="text-xs text-ivory-400">@{c.username}{c.sample ? ' · sample' : ''}</p></div>
              </div>
              <p className="mt-3 text-sm text-ivory-300">{c.bio}</p>
              {c.tags.length > 0 && <p className="mt-3 text-xs text-ivory-400">{c.tags.map((t) => `#${t}`).join('  ')}</p>}
            </>
          );
          return (
            <li key={c.username}>
              {c.sample
                ? <div className="h-full rounded-lg border border-ink-700 bg-ink-900 p-5">{body}</div>
                : <a href={`/u/${c.username}/`} className="block h-full rounded-lg border border-ink-700 bg-ink-900 p-5 transition-colors hover:border-champagne-500/60">{body}</a>}
            </li>
          );
        })}
      </ul>
      <p className="mt-4 text-xs text-ivory-500">Everything on Private is for adults aged 18 and over. Creators are identity-verified before they can publish.</p>
    </section>
  );
}
