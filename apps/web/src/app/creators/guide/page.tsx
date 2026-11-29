import type { Metadata } from 'next';
import Link from 'next/link';
import { GoalPlanner } from '@/components/app/growth';
import { Badge } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Creator guide: plan a ₦500,000 month',
  description: 'The arithmetic and the habits behind a ₦500,000 month on ZEITGEIST PRIVATE. A plan, not a promise.',
  alternates: { canonical: '/creators/guide/' }, robots: { index: true, follow: true },
};

const plan = [
  ['Week 1 · Set up properly', 'Finish verification, write a clear bio, create two or three tiers (an entry tier, a main tier, a premium tier) and publish at least five posts so new members see a full page.'],
  ['Weeks 2–4 · Bring your existing audience', 'Share your invite link where your audience already is: your own social accounts, newsletter or messages. People pay creators they already follow; the platform does not send you buyers.'],
  ['Month 2 · Keep a schedule', 'Post on fixed days and say when. Use Analytics to see which tiers sell and when members cancel.'],
  ['Month 3 onward · Grow and retain', 'Add a reason to stay: a monthly exclusive, replies to members, bundles. Invite other creators and earn from our commission via the referral programme.'],
];
const rules = [
  'Nobody can promise you ₦500,000. Your income depends on your audience, your prices and how often you publish.',
  'The simplest route is more members or a higher price. Raise prices slowly and keep a cheaper entry tier.',
  'Renewals are manual bank transfers, so remind members before their period ends. Retention matters more than sign-ups.',
  'Never share anyone’s content without consent, and never use under-18s or unverified participants. Breaking the Content Policy ends the account.',
];

export default function Page() {
  return (
    <>
      <header className="container-page flex items-center justify-between py-6"><Link href="/creators/" className="font-display text-xl text-ivory-50">← For creators</Link><Badge tone="metal">18+ only</Badge></header>
      <main id="main" className="container-page max-w-4xl space-y-14 py-12">
        <section><p className="eyebrow">Creator guide</p><h1 className="mt-4 font-display text-5xl leading-tight">How to plan a <span className="text-champagne-400">₦500,000 month</span></h1>
          <p className="mt-5 max-w-2xl text-lg text-ivory-300">We are new and have no earnings history to quote, so here is the arithmetic and a practical plan instead. Pick a price, see how many paying members that goal needs, then work backwards.</p></section>
        <GoalPlanner />
        <section aria-labelledby="plan"><h2 id="plan" className="font-display text-3xl">A 90-day plan</h2>
          <ol className="mt-6 space-y-4">{plan.map(([t, b]) => <li key={t} className="rounded-lg border border-ink-700 bg-ink-900 p-5"><h3 className="text-lg text-ivory-50">{t}</h3><p className="mt-2 text-ivory-300">{b}</p></li>)}</ol></section>
        <section aria-labelledby="real"><h2 id="real" className="font-display text-3xl">Straight talk</h2>
          <ul className="mt-4 list-disc space-y-2 pl-6 text-ivory-300">{rules.map((r) => <li key={r}>{r}</li>)}</ul></section>
        <div className="flex flex-wrap gap-3"><Link href="/register/" className="inline-flex min-h-12 items-center rounded-md bg-champagne-400 px-7 font-medium text-ink-950 hover:bg-champagne-300">Apply as a creator</Link><Link href="/creators/" className="inline-flex min-h-12 items-center rounded-md border border-ink-600 px-7 text-ivory-100">How the money works</Link></div>
      </main>
    </>
  );
}
