'use client';
import { useState } from 'react';
import { Button, Card, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Loading, StatusBadge, day } from './bits';
import { useOptionalSession } from './Gate';

const post = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const field = 'min-h-11 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 py-2 text-ivory-100';
const REASONS: Array<[string, string]> = [['ILLEGAL', 'Illegal content'], ['UNDERAGE', 'Someone may be under 18'], ['NON_CONSENSUAL', 'Shared without consent'], ['HARASSMENT', 'Harassment or abuse'], ['IMPERSONATION', 'Impersonation'], ['SPAM', 'Spam or scam'], ['OTHER', 'Something else']];

/** Report content, a creator or a message. Signed-out visitors are sent to sign in. */
export function ReportButton({ targetType, targetId, username, label = 'Report' }: { targetType: 'CONTENT' | 'CREATOR' | 'MESSAGE'; targetId?: string; username?: string; label?: string }) {
  const me = useOptionalSession();
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('HARASSMENT');
  const [details, setDetails] = useState('');
  const [done, setDone] = useState(false);
  if (!me) return <a href="/login/" className="text-sm text-ivory-400 underline hover:text-ivory-100">{label}</a>;
  if (done) return <span className="text-sm text-ivory-300">Thanks. Our team will review this.</span>;
  if (!open) return <button type="button" onClick={() => setOpen(true)} className="min-h-11 text-sm text-ivory-400 underline hover:text-ivory-100">{label}</button>;
  return (
    <Card className="space-y-3 p-4">
      <label className="block text-sm font-medium" htmlFor={`r-${targetId ?? username}`}>What’s wrong?</label>
      <select id={`r-${targetId ?? username}`} className={field} value={reason} onChange={(e) => setReason(e.target.value)}>{REASONS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
      <textarea aria-label="Details (optional)" rows={3} maxLength={1000} placeholder="Details (optional)" className={field} value={details} onChange={(e) => setDetails(e.target.value)} />
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <div className="flex gap-2">
        <Button loading={act.busy === 'rep'} onClick={() => act.run('rep', () => post('/reports', { targetType, ...(username ? { targetUsername: username } : { targetId }), reason, details: details || undefined }), () => setDone(true))}>Send report</Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
      <p className="text-xs text-ivory-400">If someone is in danger, contact the police first.</p>
    </Card>
  );
}

/** Members with an active membership can message a creator. */
export function MessageCreator({ username }: { username: string }) {
  const me = useOptionalSession();
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  if (!me) return null;
  if (sent) return <p className="text-sm text-ivory-300">Sent. <a className="text-champagne-400 underline" href={`/inbox/?thread=${sent}`}>Open conversation</a></p>;
  if (!open) return <Button variant="secondary" onClick={() => setOpen(true)}>Message</Button>;
  return (
    <div className="space-y-2">
      <textarea aria-label="Message" rows={3} maxLength={2000} className={field} value={body} onChange={(e) => setBody(e.target.value)} />
      {act.error && <Notice tone="warning">{act.error}</Notice>}
      <div className="flex gap-2"><Button loading={act.busy === 'msg'} disabled={!body.trim()} onClick={() => act.run('msg', () => post<{ threadId: string }>('/messages', { toUsername: username, body }), (r) => setSent(r.threadId))}>Send</Button><Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
    </div>
  );
}

export function AppealButton({ contentId, onDone }: { contentId: string; onDone?: () => void }) {
  const act = useAction();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [done, setDone] = useState(false);
  if (done) return <span className="text-sm text-ivory-300">Appeal sent. We’ll notify you.</span>;
  if (!open) return <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>Appeal</Button>;
  return (
    <div className="mt-2 space-y-2">
      <textarea aria-label="Why should this be reinstated?" rows={3} maxLength={2000} placeholder="Why should this be reinstated? (at least 20 characters)" className={field} value={text} onChange={(e) => setText(e.target.value)} />
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <div className="flex gap-2"><Button size="sm" loading={act.busy === 'ap'} disabled={text.trim().length < 20} onClick={() => act.run('ap', () => post('/appeals', { contentId, statement: text }), () => { setDone(true); onDone?.(); })}>Send appeal</Button><Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
    </div>
  );
}

interface Notif { id: string; title: string; body: string; url: string | null; readAt: string | null; createdAt: string }
interface Thread { id: string; with: { displayName: string; username: string | null; isCreator: boolean }; unread: number; lastMessageAt: string }
interface Msg { id: string; mine: boolean; body: string; createdAt: string }
interface ThreadView { id: string; blocked: boolean; canBlock: boolean; messages: Msg[] }

function Conversation({ id, onBack, onChanged }: { id: string; onBack: () => void; onChanged: () => void }) {
  const t = useLoad<ThreadView>(`/messages/threads/${id}`);
  const act = useAction();
  const [body, setBody] = useState('');
  if (t.loading) return <Loading />;
  if (t.error || !t.data) return <ErrorNotice error={t.error} />;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between"><Button variant="ghost" size="sm" onClick={onBack}>← Back</Button>
        {t.data.canBlock && !t.data.blocked && <Button variant="ghost" size="sm" loading={act.busy === 'blk'} onClick={() => act.run('blk', () => post(`/messages/threads/${id}/block`), () => t.reload())}>Block member</Button>}</div>
      <ul className="space-y-2">{t.data.messages.map((m) => (
        <li key={m.id} className={`max-w-[85%] rounded-lg border p-3 text-sm ${m.mine ? 'ml-auto border-champagne-500/40 bg-ink-800' : 'border-ink-700 bg-ink-900'}`}>
          <p className="whitespace-pre-wrap">{m.body}</p>
          <p className="mt-1 flex items-center justify-between gap-3 text-xs text-ivory-500"><span>{day(m.createdAt)}</span>{!m.mine && <ReportButton targetType="MESSAGE" targetId={m.id} />}</p>
        </li>))}</ul>
      {t.data.blocked ? <Notice tone="info">Messaging is closed in this conversation.</Notice> : (
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); act.run('send', () => post(`/messages/threads/${id}`, { body }), () => { setBody(''); t.reload(); onChanged(); }); }}>
          {act.error && <Notice tone="danger">{act.error}</Notice>}
          <textarea aria-label="Your message" rows={3} maxLength={2000} className={field} value={body} onChange={(e) => setBody(e.target.value)} />
          <Button type="submit" loading={act.busy === 'send'} disabled={!body.trim()}>Send</Button>
        </form>)}
    </div>
  );
}

export function InboxPage() {
  const notes = useLoad<{ items: Notif[]; unread: number }>('/notifications');
  const threads = useLoad<Thread[]>('/messages/threads');
  const act = useAction();
  const [tab, setTab] = useState<'notes' | 'msgs'>(typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('thread') ? 'msgs' : 'notes');
  const [open, setOpen] = useState<string | null>(typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('thread') : null);
  const tabBtn = (k: 'notes' | 'msgs', label: string) => <button type="button" role="tab" aria-selected={tab === k} onClick={() => { setTab(k); setOpen(null); }} className={`min-h-11 rounded-md px-4 text-sm ${tab === k ? 'bg-ink-700 text-ivory-50' : 'text-ivory-300 hover:text-ivory-50'}`}>{label}</button>;
  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div role="tablist" className="flex gap-2">{tabBtn('notes', `Notifications${notes.data?.unread ? ` (${notes.data.unread})` : ''}`)}{tabBtn('msgs', 'Messages')}</div>
      {tab === 'notes' && (notes.loading ? <Loading /> : notes.error ? <ErrorNotice error={notes.error} /> : !notes.data?.items.length ? <Empty>No notifications yet.</Empty> : (
        <div className="space-y-3">
          {notes.data.unread > 0 && <Button variant="secondary" size="sm" loading={act.busy === 'all'} onClick={() => act.run('all', () => post('/notifications/read', {}), () => notes.reload())}>Mark all as read</Button>}
          <ul className="space-y-2">{notes.data.items.map((n) => (
            <li key={n.id} className={`rounded-lg border p-4 ${n.readAt ? 'border-ink-700 bg-ink-900' : 'border-champagne-500/40 bg-ink-850'}`}>
              <p className="font-medium">{n.url ? <a href={n.url} className="hover:underline">{n.title}</a> : n.title}</p>
              {n.body && <p className="mt-1 text-sm text-ivory-300">{n.body}</p>}<p className="mt-1 text-xs text-ivory-500">{day(n.createdAt)}</p>
            </li>))}</ul>
        </div>))}
      {tab === 'msgs' && (open ? <Conversation id={open} onBack={() => setOpen(null)} onChanged={() => threads.reload()} /> : threads.loading ? <Loading /> : threads.error ? <ErrorNotice error={threads.error} /> : !threads.data?.length ? <Empty>No conversations yet. Members can message creators they have an active membership with, from the creator’s page.</Empty> : (
        <ul className="space-y-2">{threads.data.map((t) => (
          <li key={t.id}><button type="button" onClick={() => setOpen(t.id)} className="flex min-h-14 w-full items-center justify-between rounded-lg border border-ink-700 bg-ink-900 p-4 text-left hover:border-champagne-500/60">
            <span><span className="font-medium">{t.with.displayName}</span>{t.with.username && <span className="text-sm text-ivory-400"> @{t.with.username}</span>}<span className="block text-xs text-ivory-500">{day(t.lastMessageAt)}</span></span>
            {t.unread > 0 && <span className="rounded-full bg-champagne-400 px-2 py-0.5 text-xs font-medium text-ink-950">{t.unread}</span>}
          </button></li>))}</ul>))}
    </div>
  );
}

// ───────── admin: reports + appeals ─────────
interface Report { id: string; targetType: string; targetId: string; reason: string; priority: number; details: string; createdAt: string }
interface Appeal { id: string; contentId: string; statement: string; createdAt: string; title: string; takedownReason: string | null }

export function ReportsConsole() {
  const reports = useLoad<Report[]>('/admin/reports');
  const appeals = useLoad<Appeal[]>('/admin/appeals');
  const act = useAction();
  const [note, setNote] = useState<Record<string, string>>({});
  const [shown, setShown] = useState<Record<string, string>>({});
  const n = (id: string) => note[id] ?? '';
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <section className="space-y-3"><h2 className="font-display text-2xl">Reports</h2>
        {reports.error ? <ErrorNotice error={reports.error} /> : !reports.data ? <Loading /> : !reports.data.length ? <Empty>No open reports.</Empty> : (
          <ul className="space-y-3">{reports.data.map((r) => (
            <li key={r.id}><Card className="space-y-2 p-4">
              <div className="flex items-center justify-between gap-3"><p className="font-medium">{r.reason.replace(/_/g, ' ').toLowerCase()} · {r.targetType.toLowerCase()}</p>{r.priority > 0 && <StatusBadge status="URGENT" />}</div>
              {r.details && <p className="text-sm text-ivory-300">{r.details}</p>}<p className="text-xs text-ivory-500">{day(r.createdAt)} · id {r.targetId.slice(0, 8)}</p>
              {r.targetType === 'MESSAGE' && (shown[r.id] ? <p className="whitespace-pre-wrap rounded border border-ink-700 bg-ink-800 p-3 text-sm">{shown[r.id]}</p> : <Button size="sm" variant="secondary" loading={act.busy === `m${r.id}`} onClick={() => act.run(`m${r.id}`, () => api<{ body: string }>(`/admin/reports/${r.id}/message`), (m) => setShown({ ...shown, [r.id]: m.body }))}>Read reported message</Button>)}
              {r.targetType === 'CONTENT' && <a className="text-sm text-champagne-400 underline" href={`/c/${r.targetId}/`}>Open content</a>}
              <input aria-label="Decision note" placeholder="Decision note (required)" className={field} value={n(r.id)} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} />
              <div className="flex gap-2">{(['ACTIONED', 'DISMISSED'] as const).map((d) => <Button key={d} size="sm" variant={d === 'ACTIONED' ? 'primary' : 'secondary'} disabled={n(r.id).trim().length < 5} loading={act.busy === r.id + d} onClick={() => act.run(r.id + d, () => post(`/admin/reports/${r.id}/decide`, { decision: d, note: n(r.id) }), () => reports.reload())}>{d === 'ACTIONED' ? 'Action taken' : 'Dismiss'}</Button>)}</div>
            </Card></li>))}</ul>)}
      </section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Appeals</h2>
        {appeals.error ? <p className="text-sm text-ivory-400">Appeals are decided by senior staff.</p> : !appeals.data ? <Loading /> : !appeals.data.length ? <Empty>No open appeals.</Empty> : (
          <ul className="space-y-3">{appeals.data.map((a) => (
            <li key={a.id}><Card className="space-y-2 p-4">
              <p className="font-medium">{a.title}</p>{a.takedownReason && <p className="text-xs text-ivory-400">Removed because: {a.takedownReason}</p>}
              <p className="whitespace-pre-wrap text-sm text-ivory-200">{a.statement}</p>
              <input aria-label="Decision note" placeholder="Decision note (required)" className={field} value={n(a.id)} onChange={(e) => setNote({ ...note, [a.id]: e.target.value })} />
              <div className="flex gap-2">{(['OVERTURNED', 'UPHELD'] as const).map((d) => <Button key={d} size="sm" variant={d === 'OVERTURNED' ? 'primary' : 'secondary'} disabled={n(a.id).trim().length < 5} loading={act.busy === a.id + d} onClick={() => act.run(a.id + d, () => post(`/admin/appeals/${a.id}/decide`, { decision: d, note: n(a.id) }), () => appeals.reload())}>{d === 'OVERTURNED' ? 'Reinstate for review' : 'Uphold removal'}</Button>)}</div>
            </Card></li>))}</ul>)}
      </section>
      {act.stepUp}
    </div>
  );
}
