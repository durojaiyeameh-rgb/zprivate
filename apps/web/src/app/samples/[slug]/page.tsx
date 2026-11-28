import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LeadBand } from '@/components/LeadBand';
import { SiteText } from '@/lib/site-texts';
import { SAMPLES } from '@/lib/samples';

export const dynamicParams = false;
export function generateStaticParams() { return SAMPLES.map((s) => ({ slug: s.slug })); }
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params; const s = SAMPLES.find((x) => x.slug === slug);
  return { title: s ? `${s.name} (sample profile)` : 'Sample profile' };
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params; const s = SAMPLES.find((x) => x.slug === slug);
  if (!s) notFound();
  const i = SAMPLES.indexOf(s);
  const next = SAMPLES[(i + 1) % SAMPLES.length];
  return (
    <>
      <header className="container-page flex items-center justify-between py-6">
        <Link href="/" className="inline-block"><span className="eyebrow block">Zeitgeist</span><span className="font-display text-xl leading-none text-ivory-50">Private</span></Link>
        <Link href="/register/" className="text-sm text-champagne-400 hover:underline">Create an account</Link>
      </header>
      <main id="main">
        <div className="container-page max-w-3xl">
          <p className="mb-4 rounded-md border border-ink-700 bg-ink-900 px-4 py-2 text-xs text-ivory-300"><SiteText k="samplePage" /></p>
          {s.banner
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={`/samples/${s.slug}-banner.webp`} alt="" width={1200} height={400} className="h-40 w-full rounded-lg object-cover sm:h-56" />
            : <div aria-hidden className="h-24 w-full rounded-lg bg-gradient-to-r from-ink-800 to-ink-700 sm:h-32" />}
          <div className={`${s.banner ? '-mt-12' : '-mt-10'} flex items-end gap-4 px-4`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/samples/${s.slug}-avatar.webp`} alt={`${s.name} sample avatar`} width={112} height={112} className="h-24 w-24 rounded-full border-4 border-ink-950 object-cover sm:h-28 sm:w-28" />
            <div className="pb-2"><h1 className="text-3xl">{s.name}</h1><p className="text-sm text-ivory-400">@{s.handle} · {s.city}, {s.state} · sample {s.type === 'CREATOR' ? 'creator' : 'member'}</p></div>
          </div>
          <p className="mt-8 max-w-2xl text-ivory-200">{s.bio}</p>
          <ul className="mt-4 flex flex-wrap gap-2">{s.tags.map((t) => <li key={t} className="rounded-full border border-ink-600 px-3 py-1 text-xs text-ivory-300">#{t}</li>)}</ul>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link href="/register/" className="inline-flex min-h-11 items-center rounded-md bg-champagne-400 px-5 font-medium text-ink-950 hover:bg-champagne-300">Join to follow creators like this</Link>
            <Link href="/creators/" className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-5 font-medium hover:border-champagne-400">Open your own page</Link>
          </div>
          <nav aria-label="More samples" className="mt-10 flex justify-between border-t border-ink-700 pt-6 text-sm"><Link href="/samples/" className="text-champagne-400 hover:underline">← All 105 sample profiles</Link><Link href={`/samples/${next.slug}/`} className="text-champagne-400 hover:underline">Next: {next.name} →</Link></nav>
        </div>
        <div className="mt-16"><LeadBand /></div>
      </main>
    </>
  );
}
