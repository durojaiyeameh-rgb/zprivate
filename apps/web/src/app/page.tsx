import type { Metadata } from 'next';
import { Lock, ShieldCheck, Sparkles } from 'lucide-react';
import { FeaturedCreators } from '@/components/app/featured-creators';
import { PlatformStatus } from '@/components/PlatformStatus';
import { Badge } from '@/components/ui';

export const metadata: Metadata = {
  title: { absolute: 'ZEITGEIST PRIVATE — creator memberships for verified adults in Nigeria' },
  description: 'Your world. Your audience. Your terms. A Nigerian membership platform where verified adult creators publish exclusive work and keep 85%. 18+ only.',
  alternates: { canonical: '/' },
  robots: { index: true, follow: true },
};

const pillars = [
  { icon: Sparkles, title: 'Your terms', body: 'Set your own membership tiers, pricing and release rhythm. Build a storefront under a pseudonym that is entirely yours.' },
  { icon: ShieldCheck, title: 'Verified, always', body: 'Every creator is age- and identity-verified. Legal identities stay confidential and are never exposed on public pages.' },
  { icon: Lock, title: 'Private by design', body: 'Members-only media lives in private storage and is delivered through short-lived, access-checked links. Notifications are discreet by default.' },
];

export default function Home() {
  return (
    <>
      <header className="container-page flex items-center justify-between py-6">
        <div>
          <p className="eyebrow">Zeitgeist</p>
          <p className="font-display text-xl leading-none text-ivory-50">Private</p>
        </div>
        <Badge tone="metal">18+ only</Badge>
      </header>

      <main id="main">
        <section className="relative isolate overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(107,21,48,0.28),transparent_70%)]" />
          <div className="container-page py-20 sm:py-28">
            <p className="eyebrow animate-rise">A membership marketplace for verified adults</p>
            <h1 className="mt-6 max-w-3xl animate-rise font-display text-5xl leading-[1.05] sm:text-7xl" style={{ animationDelay: '80ms' }}>
              Your world.<br />Your audience.<br /><span className="text-champagne-400">Your terms.</span>
            </h1>
            <p className="mt-8 max-w-xl animate-rise text-lg text-ivory-300" style={{ animationDelay: '160ms' }}>
              ZEITGEIST PRIVATE is where creators publish exclusive work, build paying communities and keep control of their identity, their pricing and their relationships.
            </p>
            <p className="mt-6 max-w-xl animate-rise text-sm text-ivory-400" style={{ animationDelay: '220ms' }}>
              Sign-ups are open to adults aged 18 and over.
            </p>
            <div className="mt-8 flex animate-rise flex-wrap gap-3" style={{ animationDelay: '260ms' }}>
              <a href="/register/" className="inline-flex min-h-12 items-center rounded-md bg-champagne-400 px-7 font-medium text-ink-950 hover:bg-champagne-300">Create an account</a>
              <a href="/creators/" className="inline-flex min-h-12 items-center rounded-md border border-ink-600 bg-ink-800 px-7 text-ivory-100 hover:border-ivory-400">Create on Private</a>
              <a href="/login/" className="inline-flex min-h-12 items-center px-4 text-ivory-300 hover:text-ivory-50">Sign in</a>
            </div>
          </div>
        </section>

        <div className="hairline" />

        <section aria-labelledby="pillars" className="container-page py-16 sm:py-20">
          <h2 id="pillars" className="sr-only">Principles</h2>
          <ul className="grid gap-px overflow-hidden rounded-lg border border-ink-700 bg-ink-700 sm:grid-cols-3">
            {pillars.map(({ icon: Icon, title, body }) => (
              <li key={title} className="bg-ink-900 p-7">
                <Icon className="h-5 w-5 text-champagne-400" aria-hidden />
                <h3 className="mt-5 text-xl">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ivory-300">{body}</p>
              </li>
            ))}
          </ul>
        </section>

        <FeaturedCreators />

        <section aria-labelledby="status" className="container-page pb-24">
          <div className="grid gap-10 md:grid-cols-[1fr_1.1fr] md:items-start">
            <div>
              <p className="eyebrow">Built responsibly</p>
              <h2 id="status" className="mt-3 text-3xl">What’s switched on, shown honestly.</h2>
              <p className="mt-4 text-ivory-300">
                Payments, restricted content and explicit content are each behind a separate activation gate, and this panel shows exactly where each one stands right now.
              </p>
            </div>
            <PlatformStatus />
          </div>
        </section>
      </main>

      <footer className="border-t border-ink-700">
        <div className="container-page flex flex-wrap items-center justify-between gap-3 py-8 text-xs text-ivory-400">
          <p>© {new Date().getFullYear()} ZEITGEIST PRIVATE. For adults aged 18 and over.</p>
          <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1"><a href="/legal/terms/" className="hover:text-ivory-100">Terms</a><a href="/legal/privacy/" className="hover:text-ivory-100">Privacy</a><a href="/legal/content-policy/" className="hover:text-ivory-100">Content Policy</a><a href="/legal/creator-agreement/" className="hover:text-ivory-100">Creator Agreement</a><a href="mailto:circle@zeitgeist.ng" className="hover:text-ivory-100">Contact</a></nav>
          <p>Prices in Nigerian naira (₦).</p>
        </div>
      </footer>
    </>
  );
}
