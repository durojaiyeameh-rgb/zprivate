import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { LeadBand } from '@/components/LeadBand';
import { Markdown } from '@/components/ui/Markdown';
import { LEGAL_DOCS, LEGAL_VERSION } from '@/lib/legal-content';

export const dynamicParams = false;
export function generateStaticParams() { return LEGAL_DOCS.map((d) => ({ doc: d.slug })); }
export async function generateMetadata({ params }: { params: Promise<{ doc: string }> }): Promise<Metadata> {
  const { doc } = await params; const d = LEGAL_DOCS.find((x) => x.slug === doc);
  return { title: d ? d.title : 'Legal', alternates: { canonical: `/legal/${doc}/` }, robots: { index: true, follow: true } };
}

export default async function Page({ params }: { params: Promise<{ doc: string }> }) {
  const { doc } = await params; const d = LEGAL_DOCS.find((x) => x.slug === doc);
  if (!d) notFound();
  return (
    <>
    <main id="main" className="container-page mx-auto max-w-2xl py-12">
      <Link href="/" className="inline-block"><span className="eyebrow block">Zeitgeist</span><span className="font-display text-xl leading-none text-ivory-50">Private</span></Link>
      <h1 className="mt-8 text-3xl">{d.title}</h1>
      <p className="mt-2 text-sm text-ivory-400">Version {LEGAL_VERSION} · Shey Deal Dey Company, RC 87456</p>
      <p className="mt-3 rounded-md border border-champagne-500/30 bg-ink-900 p-3 text-xs text-ivory-300">Status: approved by the operator, not yet reviewed by independent legal counsel. It may change after legal review; the version you accept is recorded.</p>
      <article className="mt-6"><Markdown source={d.body} /></article>
      <nav aria-label="Legal documents" className="mt-12 flex flex-wrap gap-x-5 gap-y-2 border-t border-ivory-50/10 pt-6 text-sm">
        {LEGAL_DOCS.map((x) => <Link key={x.slug} href={`/legal/${x.slug}/`} className="text-champagne-400 hover:underline" aria-current={x.slug === d.slug ? 'page' : undefined}>{x.title}</Link>)}
      </nav>
    </main>
    <LeadBand />
    </>
  );
}
