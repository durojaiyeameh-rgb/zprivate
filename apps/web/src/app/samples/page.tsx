import type { Metadata } from 'next';
import Link from 'next/link';
import { LeadBand } from '@/components/LeadBand';
import { SiteText } from '@/lib/site-texts';
import { SAMPLES } from '@/lib/samples';

export const metadata: Metadata = { title: 'Sample profiles', description: 'What a creator page looks like on ZEITGEIST PRIVATE. Illustrative profiles of fictional people.' };
const ZONES = ['South West', 'South East', 'South South', 'North Central', 'North West', 'North East'];

export default function Page() {
  return (
    <>
      <header className="container-page flex items-center justify-between py-6">
        <Link href="/" className="inline-block"><span className="eyebrow block">Zeitgeist</span><span className="font-display text-xl leading-none text-ivory-50">Private</span></Link>
        <Link href="/register/" className="text-sm text-champagne-400 hover:underline">Create an account</Link>
      </header>
      <main id="main">
        <div className="container-page">
          <p className="eyebrow">Sample profiles</p>
          <h1 className="mt-3 text-4xl">What a creator page looks like</h1>
          <p className="mt-3 max-w-2xl text-sm text-ivory-400"><SiteText k="sampleStrip" /></p>
          {ZONES.map((z) => (
            <section key={z} aria-label={z} className="mt-10">
              <h2 className="text-xl text-ivory-200">{z}</h2>
              <ul className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {SAMPLES.filter((s) => s.zone === z).map((s) => (
                  <li key={s.slug}>
                    <Link href={`/samples/${s.slug}/`} className="group block h-full rounded-lg border border-ink-700 bg-ink-900 p-3 transition hover:border-champagne-400/60">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/samples/${s.slug}-avatar.webp`} alt="" width={56} height={56} loading="lazy" className="h-14 w-14 rounded-full object-cover" />
                      <p className="mt-2 truncate text-sm font-medium group-hover:text-champagne-400">{s.name}</p>
                      <p className="truncate text-xs text-ivory-400">@{s.handle}</p>
                      <p className="truncate text-xs text-ivory-400">{s.city}, {s.state}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="mt-16"><LeadBand /></div>
      </main>
    </>
  );
}
