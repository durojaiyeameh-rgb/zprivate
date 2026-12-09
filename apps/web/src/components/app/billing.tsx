'use client';
import { Button, Card, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { useState } from 'react';
import { Empty, ErrorNotice, Instructions, Loading, PaymentInstructions, StatusBadge, day, naira } from './bits';

interface Sub { id: string; tier: string; creator: string; interval: string; priceKobo: number; status: string; currentPeriodEnd: string | null; cancelAtPeriodEnd: boolean }
interface Pay { id: string; reference: string; amountKobo: number; purpose: string; status: string; createdAt: string; settledAt: string | null; refundedKobo: number; failureReason: string | null }

export function BillingPanel() {
  const subs = useLoad<Sub[]>('/billing/subscriptions');
  const pays = useLoad<Pay[]>('/billing/payments');
  const act = useAction();
  const [pay, setPay] = useState<Instructions | null>(null);
  const reload = () => { subs.reload(); pays.reload(); };
  const renew = (id: string) => act.run(`r${id}`, () => api<Instructions>(`/billing/subscriptions/${id}/renew`, { method: 'POST' }), (r) => { setPay(r); reload(); });
  const cancel = (id: string) => act.run(`c${id}`, () => api(`/billing/subscriptions/${id}/cancel`, { method: 'POST' }), reload);
  const sent = () => pay && act.run('sent', () => api(`/billing/payments/${pay.paymentId}/sent`, { method: 'POST' }), () => { setPay({ ...pay, status: 'PENDING' }); reload(); });
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <Notice tone="info" title="How payment works">You pay by bank transfer and our finance team confirms it, usually within 30 minutes. If it takes longer, email <a href="mailto:circle@zeitgeist.ng" className="text-champagne-400 hover:underline">circle@zeitgeist.ng</a>. Memberships don’t renew by themselves — you’ll renew here when you’re ready.</Notice>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      {pay && <PaymentInstructions i={pay} onSent={sent} sending={act.busy === 'sent'} />}
      <section aria-labelledby="m-h" className="space-y-3">
        <h2 id="m-h" className="font-display text-2xl">Your memberships</h2>
        {subs.loading ? <Loading /> : subs.error ? <ErrorNotice error={subs.error} /> : !subs.data?.length ? <Empty>You haven’t joined any memberships yet. Find a creator on Discover.</Empty> : (
          <ul className="space-y-3">{subs.data.map((s) => (
            <li key={s.id}><Card className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div><p className="font-medium">{s.tier} <span className="text-ivory-400">· @{s.creator}</span></p><p className="text-sm text-ivory-400">{naira(s.priceKobo)} / {s.interval.toLowerCase()} · {s.status === 'ACTIVE' ? `${s.cancelAtPeriodEnd ? 'ends' : 'paid until'} ${day(s.currentPeriodEnd)}` : s.status === 'EXPIRED' ? `expired ${day(s.currentPeriodEnd)}` : ''}</p></div>
              <div className="flex items-center gap-2"><StatusBadge status={s.status} />
                {['ACTIVE', 'EXPIRED'].includes(s.status) && <Button size="sm" variant="secondary" onClick={() => renew(s.id)} loading={act.busy === `r${s.id}`}>Renew</Button>}
                {['ACTIVE', 'INCOMPLETE'].includes(s.status) && !s.cancelAtPeriodEnd && <Button size="sm" variant="ghost" onClick={() => cancel(s.id)} loading={act.busy === `c${s.id}`}>Cancel</Button>}
              </div>
            </Card></li>))}</ul>)}
      </section>
      <section aria-labelledby="p-h" className="space-y-3">
        <h2 id="p-h" className="font-display text-2xl">Payments</h2>
        {pays.loading ? <Loading /> : pays.error ? <ErrorNotice error={pays.error} /> : !pays.data?.length ? <Empty>No payments yet.</Empty> : (
          <div className="overflow-x-auto rounded-lg border border-ink-700"><table className="w-full min-w-[32rem] text-left text-sm">
            <caption className="sr-only">Your payments</caption>
            <thead className="bg-ink-900 text-ivory-400"><tr><th scope="col" className="p-3">Reference</th><th scope="col" className="p-3">Amount</th><th scope="col" className="p-3">Date</th><th scope="col" className="p-3">Status</th></tr></thead>
            <tbody>{pays.data.map((p) => (
              <tr key={p.id} className="border-t border-ink-700"><td className="p-3 font-mono text-xs">{p.reference}</td><td className="p-3">{naira(p.amountKobo)}{p.refundedKobo > 0 && <span className="block text-xs text-ivory-400">refunded {naira(p.refundedKobo)}</span>}</td><td className="p-3">{day(p.createdAt)}</td><td className="p-3"><StatusBadge status={p.status} />{p.failureReason && <span className="mt-1 block text-xs text-ivory-400">{p.failureReason}</span>}</td></tr>))}</tbody>
          </table></div>)}
      </section>
      {act.stepUp}
    </div>
  );
}
