import type { Metadata } from 'next';
import Link from 'next/link';
import { LeadBand } from '@/components/LeadBand';
import { LEGAL_DOCS, LEGAL_VERSION } from '@/lib/legal-content';

export const metadata: Metadata = { title: 'Legal', alternates: { canonical: '/legal/' }, robots: { index: true, follow: true } };
export default function Page() {
  return (
    <>
    <main id="main" className="container-page mx-auto max-w-2xl py-12">
      <Link href="/" className="inline-block"><span className="eyebrow block">Zeitgeist</span><span className="font-display text-xl leading-none text-ivory-50">Private</span></Link>
      <h1 className="mt-8 text-3xl">Legal</h1>
      <p className="mt-2 text-sm text-ivory-400">Version {LEGAL_VERSION}</p>
      <ul className="mt-6 space-y-3">{LEGAL_DOCS.map((d) => <li key={d.slug}><Link href={`/legal/${d.slug}/`} className="text-champagne-400 hover:underline">{d.title}</Link></li>)}</ul>
    </main>
    <LeadBand />
    </>
  );
}
