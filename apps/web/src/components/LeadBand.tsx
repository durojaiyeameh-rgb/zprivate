import Link from 'next/link';

/** Call-to-action band shown at the foot of public pages. */
export function LeadBand({ heading = 'Join ZEITGEIST PRIVATE' }: { heading?: string }) {
  return (
    <section aria-label="Get started" className="border-t border-ink-700 bg-[radial-gradient(60%_100%_at_50%_0%,rgba(107,21,48,0.22),transparent_70%)]">
      <div className="container-page flex flex-col items-start gap-6 py-14 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-2xl sm:text-3xl">{heading}</h2>
          <p className="mt-2 max-w-xl text-sm text-ivory-300">Create a free account to connect with creators and other members, or apply to open your own page. For adults aged 18 and over.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link href="/register/" className="inline-flex min-h-11 items-center rounded-md bg-champagne-400 px-5 font-medium text-ink-950 hover:bg-champagne-300">Create an account</Link>
          <Link href="/creators/" className="inline-flex min-h-11 items-center rounded-md border border-ink-500 px-5 font-medium text-ivory-100 hover:border-champagne-400">Become a creator</Link>
        </div>
      </div>
    </section>
  );
}
