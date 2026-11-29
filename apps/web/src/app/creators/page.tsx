import type { Metadata } from 'next';
import Link from 'next/link';
import { BadgeCheck, Banknote, EyeOff, SlidersHorizontal } from 'lucide-react';
import { EarningsCalculator, LeadForm } from '@/components/app/creator-landing';
import { Badge } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Create on ZEITGEIST PRIVATE — keep 95% of what your members pay',
  description: 'A Nigerian membership platform for verified adult creators. Set your own prices, stay pseudonymous, keep 95% and get paid to your own bank account.',
  alternates: { canonical: '/creators/' },
  robots: { index: true, follow: true },
};

const points = [
  { icon: Banknote, title: 'You keep 95%', body: 'Creators receive 95% of what members pay and the platform keeps 5%. Payment costs come out of our 5%, not your share. Your earnings are paid out paid out to your own bank account once you reach ₦100,000.' },
  { icon: SlidersHorizontal, title: 'Your prices, your tiers', body: 'Up to five membership tiers between ₦500 and ₦1,000,000 a month, plus one-off purchases for individual pieces.' },
  { icon: EyeOff, title: 'Stay pseudonymous', body: 'Publish under a name of your choosing. Your legal name and ID are encrypted, kept apart from your profile, and never shown to members.' },
  { icon: BadgeCheck, title: 'Verified and protected', body: 'Every creator is age- and identity-verified by a person. Members-only media sits in private storage behind access-checked links.' },
];
const steps = [
  ['Create an account', 'Sign up free. You must be 18 or older.'],
  ['Apply and verify', 'Pick your username and submit your ID for manual review. Approval needs a real person to check it.'],
  ['Set up and publish', 'Add tiers and your first posts. New posts are reviewed before they go live.'],
  ['Get paid', 'Members pay by bank transfer; our team confirms each payment before access starts. Request a payout whenever your balance passes ₦100,000.'],
];

export default function Page() {
  return (
    <>
      <header className="container-page flex items-center justify-between py-6">
        <Link href="/" className="inline-block"><span className="eyebrow block">Zeitgeist</span><span className="font-display text-xl leading-none text-ivory-50">Private</span></Link>
        <Badge tone="metal">18+ only</Badge>
      </header>
      <main id="main">
        <section className="relative isolate overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[34rem] bg-[radial-gradient(60%_60%_at_50%_0%,rgba(107,21,48,0.28),transparent_70%)]" />
          <div className="container-page grid gap-12 py-16 sm:py-24 lg:grid-cols-[1.2fr_1fr] lg:items-start">
            <div>
              <p className="eyebrow">For creators</p>
              <h1 className="mt-5 font-display text-5xl leading-[1.05] sm:text-6xl">Your audience.<br /><span className="text-champagne-400">Your prices. 95% yours.</span></h1>
              <p className="mt-6 max-w-xl text-lg text-ivory-300">ZEITGEIST PRIVATE is a Nigerian membership platform for verified adult creators. Publish exclusive work, connect directly with the members who support you, build a paying community, and stay in control of your identity and your income.</p>
              <div className="mt-8 flex flex-wrap gap-3">
                <Link href="/register/" className="inline-flex min-h-12 items-center rounded-md bg-champagne-400 px-7 font-medium text-ink-950 hover:bg-champagne-300">Apply as a creator</Link>
                <a href="#interest" className="inline-flex min-h-12 items-center rounded-md border border-ink-600 bg-ink-800 px-7 text-ivory-100 hover:border-ivory-400">Not ready? Leave your details</a>
              </div>
              <p className="mt-4"><Link href="/creators/guide/" className="text-champagne-400 hover:underline">Plan a ₦500,000 month: the guide →</Link></p>
              <p className="mt-5 max-w-md text-xs text-ivory-400">We’re new, so we won’t quote anyone’s earnings. Here is exactly how the money works.</p>
            </div>
            <EarningsCalculator />
          </div>
        </section>

        <div className="hairline" />

        <section aria-labelledby="why" className="container-page py-16 sm:py-20">
          <h2 id="why" className="sr-only">Why create here</h2>
          <ul className="grid gap-px overflow-hidden rounded-lg border border-ink-700 bg-ink-700 sm:grid-cols-2">
            {points.map(({ icon: Icon, title, body }) => (
              <li key={title} className="bg-ink-900 p-7">
                <Icon className="h-5 w-5 text-champagne-400" aria-hidden />
                <h3 className="mt-5 text-xl">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ivory-300">{body}</p>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="how" className="container-page pb-16">
          <h2 id="how" className="text-3xl">How it works</h2>
          <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {steps.map(([t, b], i) => (
              <li key={t} className="rounded-lg border border-ink-700 p-6">
                <p className="font-display text-3xl text-champagne-400">{i + 1}</p>
                <h3 className="mt-3 text-lg">{t}</h3>
                <p className="mt-2 text-sm text-ivory-300">{b}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="interest" aria-labelledby="interest-h" className="container-page pb-24">
          <div className="mx-auto max-w-xl rounded-lg border border-ink-700 bg-ink-900 p-7">
            <h2 id="interest-h" className="text-2xl">Tell us about you</h2>
            <p className="mt-2 text-sm text-ivory-300">Leave your details and we’ll get in touch. You can also <Link href="/register/" className="text-champagne-400 underline">create your account</Link> right away.</p>
            <div className="mt-6"><LeadForm /></div>
          </div>
        </section>
      </main>
      <footer className="border-t border-ink-700">
        <div className="container-page flex flex-wrap items-center justify-between gap-3 py-8 text-xs text-ivory-400">
          <p>© {new Date().getFullYear()} ZEITGEIST PRIVATE · Shey Deal Dey Company, RC 87456. For adults aged 18 and over.</p>
          <nav aria-label="Legal" className="flex flex-wrap gap-x-4 gap-y-1"><a href="/legal/terms/" className="hover:text-ivory-100">Terms</a><a href="/legal/privacy/" className="hover:text-ivory-100">Privacy</a><a href="/legal/content-policy/" className="hover:text-ivory-100">Content Policy</a><a href="/legal/creator-agreement/" className="hover:text-ivory-100">Creator Agreement</a></nav>
        </div>
      </footer>
    </>
  );
}
