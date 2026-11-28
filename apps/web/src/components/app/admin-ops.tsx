'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Loading, StatusBadge, day, naira } from './bits';

const post = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const field = 'min-h-11 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100';

interface Overview {
  users: { total: number; active: number; suspended: number };
  creators: { approved: number; awaitingReview: number };
  queues: { content: number; reports: number; urgentReports: number; appeals: number; newLeads: number };
  finance?: { paymentsAwaitingConfirmation: number; payoutsAwaitingApproval: number; receivedKobo: number };
}
const Stat = ({ label, value, href, urgent }: { label: string; value: string | number; href?: string; urgent?: boolean }) => {
  const inner = <Card className={`p-4 ${urgent ? 'border-signal-danger/60' : ''}`}><p className="text-sm text-ivory-400">{label}</p><p className="mt-1 font-display text-3xl">{value}</p></Card>;
  return href ? <Link href={href} className="block rounded-lg hover:ring-1 hover:ring-champagne-500/50">{inner}</Link> : inner;
};

export function OverviewConsole() {
  const { data: o, error, loading } = useLoad<Overview>('/admin/overview');
  if (loading) return <Loading />;
  if (error || !o) return <ErrorNotice error={error} />;
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <section className="space-y-3"><h2 className="font-display text-2xl">Needs attention</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Stat label="Creator applications" value={o.creators.awaitingReview} href="/admin/creators" urgent={o.creators.awaitingReview > 0} />
          <Stat label="Content awaiting review" value={o.queues.content} href="/admin/moderation" urgent={o.queues.content > 0} />
          <Stat label={`Open reports${o.queues.urgentReports ? ` (${o.queues.urgentReports} urgent)` : ''}`} value={o.queues.reports} href="/admin/reports" urgent={o.queues.urgentReports > 0} />
          <Stat label="Open appeals" value={o.queues.appeals} href="/admin/reports" />
          <Stat label="New creator leads" value={o.queues.newLeads} href="/admin/leads" />
          {o.finance && <Stat label="Payments to confirm" value={o.finance.paymentsAwaitingConfirmation} href="/admin/finance" urgent={o.finance.paymentsAwaitingConfirmation > 0} />}
          {o.finance && <Stat label="Payouts to approve" value={o.finance.payoutsAwaitingApproval} href="/admin/finance" />}
        </div></section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Platform</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <Stat label="Accounts" value={o.users.total} href="/admin/users" /><Stat label="Active" value={o.users.active} /><Stat label="Suspended" value={o.users.suspended} />
          <Stat label="Approved creators" value={o.creators.approved} />
          {o.finance && <Stat label="Total received" value={naira(o.finance.receivedKobo)} />}
        </div></section>
    </div>
  );
}

interface U { id: string; email: string; displayName: string | null; roles: string[]; status: string; mfaEnabled: boolean; creatorStatus: string | null; createdAt: string; lastLoginAt: string | null }
export function UsersConsole() {
  const [q, setQ] = useState('');
  const [term, setTerm] = useState('');
  const list = useLoad<U[]>(`/admin/users?q=${encodeURIComponent(term)}`);
  const act = useAction();
  const [reason, setReason] = useState<Record<string, string>>({});
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <form className="flex gap-2" role="search" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); }}>
        <input aria-label="Search by email or name" placeholder="Search by email or name" className={field} value={q} onChange={(e) => setQ(e.target.value)} /><Button type="submit">Search</Button>
      </form>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      {list.error ? <ErrorNotice error={list.error} /> : !list.data ? <Loading /> : !list.data.length ? <Empty>No matching accounts.</Empty> : (
        <ul className="space-y-3">{list.data.map((u) => {
          const r = reason[u.id] ?? ''; const sus = u.status === 'SUSPENDED';
          return (
            <li key={u.id}><Card className="space-y-2 p-4">
              <div className="flex items-center justify-between gap-3"><p className="font-medium">{u.displayName ?? '(no name)'} <span className="text-sm font-normal text-ivory-400">{u.email}</span></p><StatusBadge status={u.status} /></div>
              <p className="text-xs text-ivory-400">{u.roles.join(', ').toLowerCase().replace(/_/g, ' ')}{u.creatorStatus ? ` · creator ${u.creatorStatus.toLowerCase()}` : ''} · joined {day(u.createdAt)}{u.lastLoginAt ? ` · last seen ${day(u.lastLoginAt)}` : ''}{u.mfaEnabled ? ' · 2-step on' : ''}</p>
              {(u.status === 'ACTIVE' || sus) && (
                <div className="flex flex-wrap gap-2"><input aria-label="Reason" placeholder="Reason (required)" className={`${field} max-w-xs`} value={r} onChange={(e) => setReason({ ...reason, [u.id]: e.target.value })} />
                  <Button size="sm" variant={sus ? 'secondary' : 'danger'} disabled={r.trim().length < 5} loading={act.busy === u.id} onClick={() => act.run(u.id, () => post(`/admin/users/${u.id}/${sus ? 'reinstate' : 'suspend'}`, { reason: r }), () => { setReason({ ...reason, [u.id]: '' }); list.reload(); })}>{sus ? 'Reinstate' : 'Suspend'}</Button></div>)}
            </Card></li>); })}</ul>)}
      {act.stepUp}
    </div>
  );
}

interface Settings {
  gates: { liveTransactions: boolean; restrictedContent: boolean; explicitContent: boolean; reasons: string[] };
  config: { paymentProvider: string; bank: string; accountName: string; commissionPercent: number; payoutMinimumKobo: number; legalVersion: string; legalApproval: string; mailMode: string };
  recentActivity: Array<{ action: string; resourceType: string; outcome: string; at: string }>;
}
const GATES: Array<['liveTransactions' | 'restrictedContent' | 'explicitContent', string, string]> = [['liveTransactions', 'Payments', 'New purchases and memberships'], ['restrictedContent', 'Restricted content', 'Sensual and adult-classified posts'], ['explicitContent', 'Explicit content', 'Explicit-classified posts']];
export function SettingsConsole() {
  const s = useLoad<Settings>('/admin/settings');
  const act = useAction();
  if (s.loading) return <Loading />;
  if (s.error || !s.data) return <ErrorNotice error={s.error} />;
  const d = s.data;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <section className="space-y-3"><h2 className="font-display text-2xl">Switches</h2>
        <p className="text-sm text-ivory-400">Pause any of these instantly if something goes wrong. Pausing stops new activity; it never deletes anything. Turning one back on only works if the deployment allows it.</p>
        <ul className="space-y-2">{GATES.map(([k, label, hint]) => (
          <li key={k}><Card className="flex items-center justify-between gap-3 p-4"><div><p className="font-medium">{label} <StatusBadge status={d.gates[k] ? 'ON' : 'PAUSED'} /></p><p className="text-xs text-ivory-400">{hint}</p></div>
            <Button size="sm" variant={d.gates[k] ? 'danger' : 'secondary'} loading={act.busy === k} onClick={() => act.run(k, () => post('/admin/settings/gate', { gate: k, enabled: !d.gates[k] }), () => s.reload())}>{d.gates[k] ? 'Pause' : 'Resume'}</Button></Card></li>))}</ul>
        {d.gates.reasons.length > 0 && <p className="text-xs text-ivory-500">{d.gates.reasons.join(' · ')}</p>}
      </section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Configuration</h2>
        <Card className="p-4"><dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          {([['Payments', d.config.paymentProvider.replace('_', ' ')], ['Bank', `${d.config.bank} · ${d.config.accountName}`], ['Platform commission', `${d.config.commissionPercent}%`], ['Minimum payout', naira(d.config.payoutMinimumKobo)], ['Legal documents', `version ${d.config.legalVersion}`], ['Legal approval', d.config.legalApproval], ['Email', d.config.mailMode]] as const).map(([k, v]) => <div key={k}><dt className="text-ivory-400">{k}</dt><dd>{v}</dd></div>)}
        </dl><p className="mt-3 text-xs text-ivory-500">These values are set on the server for safety. Ask your developer to change them.</p></Card></section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Recent activity</h2>
        <ul className="divide-y divide-ink-700 rounded-lg border border-ink-700 text-sm">{d.recentActivity.map((a, i) => <li key={i} className="flex justify-between gap-3 px-4 py-2"><span>{a.action.replace(/[._]/g, ' ')}</span><span className="text-ivory-500">{day(a.at)}</span></li>)}</ul></section>
      {act.stepUp}
    </div>
  );
}
