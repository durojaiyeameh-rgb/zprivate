import Link from 'next/link';
import { SiteText } from '@/lib/site-texts';
import { FEATURED_SAMPLES as SAMPLES } from '@/lib/samples-featured';

/** Nine clickable sample profiles. Always labelled as illustrations: these are fictional people, not accounts. */
export function SampleStrip() {
  return (
    <section aria-labelledby="samples" className="container-page py-16 sm:py-20">
      <p className="eyebrow">Sample profiles</p>
      <h2 id="samples" className="mt-3 text-3xl">What a creator page looks like</h2>
      <p className="mt-3 max-w-2xl text-sm text-ivory-400"><SiteText k="sampleStrip" /></p>
      <ul className="mt-8 flex snap-x gap-4 overflow-x-auto pb-4 [scrollbar-width:thin]">
        {SAMPLES.map((s) => (
          <li key={s.slug} className="w-44 shrink-0 snap-start">
            <Link href={`/samples/${s.slug}/`} className="group block overflow-hidden rounded-lg border border-ink-700 bg-ink-900 transition hover:border-champagne-400/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-champagne-400">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={`/samples/${s.slug}-banner.webp`} alt="" width={176} height={59} loading="lazy" className="h-16 w-full object-cover" />
              <div className="-mt-7 px-3 pb-4">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={`/samples/${s.slug}-avatar.webp`} alt="" width={56} height={56} loading="lazy" className="h-14 w-14 rounded-full border-2 border-ink-900 object-cover" />
                <p className="mt-2 truncate font-medium group-hover:text-champagne-400">{s.name}</p>
                <p className="truncate text-xs text-ivory-400">@{s.handle}</p>
                <p className="mt-1 truncate text-xs text-ivory-400">{s.city}, {s.state}</p>
              </div>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-2"><Link href="/samples/" className="text-sm text-champagne-400 hover:underline">See all 105 sample profiles →</Link></p>
    </section>
  );
}
