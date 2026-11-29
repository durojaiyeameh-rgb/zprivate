'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, Notice, TextField } from '@/components/ui';
import { useLoad } from '@/lib/use-api';
import { splitKobo } from '@/lib/revenue';
import { Empty, ErrorNotice, Loading, naira } from './bits';

interface Analytics {
  days: number; activeMembers: number; newMembers: number; lostMembers: number; churnPercent: number; monthlyRecurringKobo: number; netEarningsKobo: number; avgPerMemberKobo: number;
  tiers: { name: string; monthlyPriceKobo: number; members: number }[]; daily: { date: string; netKobo: number }[]; content: { published: number; lastPublishedAt: string | null };
}

export function AnalyticsPanel() {
  const [days, setDays] = useState(30);
  const a = useLoad<Analytics>(`/studio/analytics?days=${days}`);
  if (a.loading) return <Loading />;
  if (a.error) return <ErrorNotice error={a.error} />;
  const d = a.data!;
  const max = Math.max(1, ...d.daily.map((x) => x.netKobo));
  const stats: [string, string][] = [
    ['Active members', String(d.activeMembers)], ['Monthly recurring', naira(d.monthlyRecurringKobo)], [`Net earned, ${d.days} days`, naira(d.netEarningsKobo)],
    ['New members', String(d.newMembers)], ['Cancelled', String(d.lostMembers)], ['Churn', `${d.churnPercent}%`],
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div className="flex items-center gap-2" role="group" aria-label="Time range">
        {[7, 30, 90].map((n) => <Button key={n} variant={n === days ? 'primary' : 'secondary'} onClick={() => setDays(n)}>{n} days</Button>)}
      </div>
      <dl className="grid gap-4 sm:grid-cols-3">
        {stats.map(([k, v]) => <Card key={k} className="p-4"><dt className="text-xs uppercase tracking-wide text-ivory-400">{k}</dt><dd className="mt-1 font-display text-2xl text-ivory-50">{v}</dd></Card>)}
      </dl>
      <section aria-labelledby="daily"><h2 id="daily" className="font-display text-2xl">Daily earnings (after commission)</h2>
        {d.netEarningsKobo === 0 ? <Empty>No confirmed payments in this period yet.</Empty> : (
          <div className="mt-3 flex h-32 items-end gap-px" role="img" aria-label={`Bar chart of net earnings per day over ${d.days} days`}>
            {d.daily.map((x) => <div key={x.date} title={`${x.date}: ${naira(x.netKobo)}`} className="flex-1 rounded-t bg-champagne-400/80" style={{ height: `${Math.max(2, (100 * Math.max(0, x.netKobo)) / max)}%` }} />)}
          </div>)}
      </section>
      <section aria-labelledby="tiers"><h2 id="tiers" className="font-display text-2xl">Members by tier</h2>
        {d.tiers.length ? <ul className="mt-3 space-y-2">{d.tiers.map((t) => <li key={t.name} className="flex justify-between rounded-md border border-ink-700 p-3 text-sm"><span>{t.name} · {naira(t.monthlyPriceKobo)}/month</span><span>{t.members} member{t.members === 1 ? '' : 's'}</span></li>)}</ul> : <Empty>Create a membership tier to start.</Empty>}
      </section>
      <p className="text-sm"><Link href="/studio/referrals/" className="text-champagne-400 hover:underline">Invite other creators and earn from our share →</Link></p>
      <p className="text-sm text-ivory-400">{d.content.published} published post{d.content.published === 1 ? '' : 's'}{d.content.lastPublishedAt ? `, last on ${d.content.lastPublishedAt.slice(0, 10)}` : ''}. Figures come from confirmed payments only. Views are not tracked.</p>
    </div>
  );
}

interface Ref { code: string; link: string; signedUp: number; pending: number; active: number; expired: number; earnedKobo: number; shareOfCommissionPercent: number; windowMonths: number }

export function ReferralPanel() {
  const r = useLoad<Ref>('/studio/referrals');
  const [copied, setCopied] = useState(false);
  if (r.loading) return <Loading />;
  if (r.error) return <ErrorNotice error={r.error} />;
  const d = r.data!;
  const copy = async () => { try { await navigator.clipboard.writeText(d.link); setCopied(true); } catch { setCopied(false); } };
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <p className="text-ivory-300">Invite other creators. When someone you invite is approved, you earn <strong>{d.shareOfCommissionPercent}% of Zeitgeist’s commission</strong> on their confirmed payments for {d.windowMonths} months. It comes out of our commission, never out of their earnings, and it is paid into your balance like any other earning.</p>
      <Card className="space-y-3 p-5"><p className="eyebrow">Your invite link</p>
        <div className="flex flex-wrap items-center gap-3"><code className="break-all rounded bg-ink-900 px-3 py-2 text-sm">{d.link}</code><Button variant="secondary" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button></div>
        <p className="text-xs text-ivory-400">Code {d.code}. Only invite people who want to create on the platform; do not spam.</p></Card>
      <dl className="grid gap-4 sm:grid-cols-4">
        {[['Signed up', String(d.signedUp)], ['Awaiting approval', String(d.pending)], ['Earning for you', String(d.active)], ['Earned', naira(d.earnedKobo)]].map(([k, v]) => <Card key={k} className="p-4"><dt className="text-xs uppercase tracking-wide text-ivory-400">{k}</dt><dd className="mt-1 font-display text-2xl">{v}</dd></Card>)}
      </dl>
      <Notice tone="info" title="Fair-use rules">Self-referrals, fake accounts and referral rewards on payments that are later refunded are not allowed; we may reverse them and suspend accounts that abuse the programme.</Notice>
    </div>
  );
}

/** Pure arithmetic: how many paying members a monthly net target needs at each price, after the platform's 5% share. No earnings are promised. */
export function GoalPlanner() {
  const [target, setTarget] = useState(500_000);
  const rows = [2000, 3000, 5000, 10000].map((p) => ({ p, keep: splitKobo(p * 100).creator, members: Math.ceil((target * 100) / splitKobo(p * 100).creator) }));
  return (
    <div className="rounded-lg border border-ink-700 bg-ink-900 p-6">
      <p className="eyebrow">Goal planner</p>
      <TextField label="Monthly goal after the 5% platform share (₦)" type="number" inputMode="numeric" min={10000} max={50000000} step={10000} value={target} onChange={(e) => setTarget(Math.min(50_000_000, Math.max(10_000, Number(e.target.value) || 0)))} />
      <table className="mt-4 w-full text-left text-sm"><caption className="sr-only">Paying members needed per monthly price</caption>
        <thead className="text-ivory-400"><tr><th className="py-1 font-normal">Monthly price</th><th className="py-1 font-normal">You keep per member</th><th className="py-1 font-normal">Members needed</th></tr></thead>
        <tbody>{rows.map(({ p, keep, members }) => <tr key={p} className="border-t border-ink-700"><td className="py-2">{naira(p * 100)}</td><td>{naira(keep)}</td><td className="font-display text-lg text-champagne-400">{members.toLocaleString('en-NG')}</td></tr>)}</tbody></table>
      <p className="mt-3 text-xs text-ivory-400">This is arithmetic, not a forecast. It assumes every member stays all month and pays by bank transfer each period.</p>
    </div>
  );
}
