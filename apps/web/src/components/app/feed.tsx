'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, Card, Notice, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Loading, naira } from './bits';

export interface FeedPost {
  id: string; kind: string; format: string; category: string; title: string; body: string; prompt: string | null; tags: string[]; label: string;
  cta: { label: string; url: string } | null; publishedAt: string; pinned: boolean;
  counts: { reactions: number; comments: number; shares: number }; myReaction: string | null;
  series: { slug: string; name: string; accent: string } | null;
  circle?: { seriesSlug: string; seriesName: string; accent: string; adultsOnly: boolean; issueId: string; issueTitle: string; issueDate: string | null };
  poll?: { total: number; myVote: string | null; options: Array<{ id: string; label: string; votes: number }> };
}
interface Page { items: FeedPost[]; page: number; hasMore: boolean }
interface Comment { id: string; body: string; createdAt: string; author: string }

const REACTIONS: Array<[string, string]> = [['LIKE', '👍'], ['LOVE', '❤️'], ['FIRE', '🔥'], ['THINK', '🤔'], ['LAUGH', '😂']];
const accent = (a?: string) => (a && /^#[0-9a-fA-F]{6}$/.test(a) ? a : '#c9a96a');
const when = (s: string) => new Date(s.replace(' ', 'T') + (s.includes('Z') || s.includes('+') ? '' : 'Z')).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

/** Opens an external destination through the click tracker; in-app links are plain links. */
export function Cta({ post }: { post: FeedPost }) {
  const act = useAction();
  if (!post.cta) return null;
  if (post.cta.url.startsWith('/')) return <Link href={post.cta.url} className="inline-flex rounded-md border border-champagne-500/60 px-4 py-2 text-sm text-champagne-400 hover:bg-ink-800">{post.cta.label}</Link>;
  const go = () => act.run('cta', () => api<{ url: string }>('/circle/click', { method: 'POST', body: JSON.stringify({ kind: 'READ', issueId: post.circle?.issueId }) }), (r) => { window.open(r.url, '_blank', 'noopener,noreferrer'); });
  return <Button onClick={go} disabled={act.busy !== null}>{post.cta.label}</Button>;
}

function Comments({ id, onCount }: { id: string; onCount: (n: number) => void }) {
  const { data, reload } = useLoad<{ items: Comment[] }>(`/feed/posts/${id}/comments`);
  const [text, setText] = useState('');
  const act = useAction();
  const send = () => act.run('c', () => api<{ commentCount: number }>(`/feed/posts/${id}/comments`, { method: 'POST', body: JSON.stringify({ body: text }) }), (r) => { setText(''); onCount(r.commentCount); reload(); });
  return (
    <div className="mt-3 space-y-3 border-t border-ink-700 pt-3">
      {data?.items.map((c) => <p key={c.id} className="text-sm"><span className="text-champagne-400">{c.author}</span> <span className="text-ivory-400">{c.body}</span></p>)}
      <div className="flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={1000} placeholder="Add a comment (no links)" aria-label="Comment" className="min-h-11 flex-1 rounded-md border border-ink-700 bg-ink-900 px-3 text-sm" />
        <Button onClick={send} disabled={!text.trim() || act.busy !== null}>Post</Button>
      </div>
      {act.error && <p role="alert" className="text-sm text-red-400">{act.error}</p>}
    </div>
  );
}

export function PostCard({ initial }: { initial: FeedPost }) {
  const [p, setP] = useState(initial);
  const [open, setOpen] = useState(false);
  const act = useAction();
  const ac = accent(p.circle?.accent ?? p.series?.accent);
  const react = (kind: string) => act.run('r', () => api<{ myReaction: string | null; reactions: number }>(`/feed/posts/${p.id}/react`, { method: 'POST', body: JSON.stringify({ kind }) }), (r) => setP({ ...p, myReaction: r.myReaction, counts: { ...p.counts, reactions: r.reactions } }));
  const vote = (optionId: string) => act.run('v', () => api(`/feed/posts/${p.id}/vote`, { method: 'POST', body: JSON.stringify({ optionId }) }).then(() => api<FeedPost>(`/feed/posts/${p.id}`)), (r) => setP(r));
  const share = async () => {
    const url = `${window.location.origin}/feed/`;
    try { if (navigator.share) await navigator.share({ title: p.title, url }); else await navigator.clipboard.writeText(url); } catch { /* cancelled */ }
    api(`/feed/posts/${p.id}/share`, { method: 'POST' }).then(() => setP((x) => ({ ...x, counts: { ...x.counts, shares: x.counts.shares + 1 } }))).catch(() => undefined);
  };
  return (
    <Card className="overflow-hidden p-0">
      <div style={{ background: ac }} className="h-1" aria-hidden />
      <article className="space-y-3 p-5">
        <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="eyebrow" style={{ color: ac }}>{p.circle ? `${p.label} · ${p.circle.seriesName}` : p.series ? `${p.label} · ${p.series.name}` : p.label}</span>
          <span className="text-xs text-ivory-400">{when(p.publishedAt)}{p.circle?.adultsOnly && ' · 18+'}</span>
        </header>
        <h2 className="font-display text-xl">{p.title}</h2>
        <p className="whitespace-pre-line text-ivory-200">{p.body}</p>
        {p.poll && (
          <ul className="space-y-2" aria-label="Poll">
            {p.poll.options.map((o) => {
              const pct = p.poll!.total ? Math.round((o.votes / p.poll!.total) * 100) : 0;
              return p.poll!.myVote ? (
                <li key={o.id} className="rounded-md border border-ink-700 p-2 text-sm"><div className="flex justify-between"><span>{o.label}{p.poll!.myVote === o.id && ' ✓'}</span><span>{pct}%</span></div><div className="mt-1 h-1.5 rounded bg-ink-700"><div className="h-1.5 rounded bg-champagne-500" style={{ width: `${pct}%` }} /></div></li>
              ) : <li key={o.id}><Button variant="secondary" className="w-full justify-start" onClick={() => vote(o.id)} disabled={act.busy !== null}>{o.label}</Button></li>;
            })}
            <li className="text-xs text-ivory-400">{p.poll.total} vote{p.poll.total === 1 ? '' : 's'}</li>
          </ul>
        )}
        {p.prompt && <p className="rounded-md bg-ink-800 p-3 text-sm text-champagne-400">{p.prompt}</p>}
        <Cta post={p} />
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Reactions">
          {REACTIONS.map(([k, e]) => <button key={k} type="button" onClick={() => react(k)} aria-pressed={p.myReaction === k} aria-label={k.toLowerCase()} className={`min-h-11 min-w-11 rounded-md border px-2 text-lg ${p.myReaction === k ? 'border-champagne-500 bg-ink-800' : 'border-ink-700'}`}>{e}</button>)}
          <span className="ml-1 text-sm text-ivory-400">{p.counts.reactions}</span>
          <Button variant="ghost" onClick={() => setOpen((o) => !o)}>{p.counts.comments} comment{p.counts.comments === 1 ? '' : 's'}</Button>
          <Button variant="ghost" onClick={share}>Share</Button>
        </div>
        {act.error && <p role="alert" className="text-sm text-red-400">{act.error}</p>}
        {open && <Comments id={p.id} onCount={(n) => setP((x) => ({ ...x, counts: { ...x.counts, comments: n } }))} />}
      </article>
    </Card>
  );
}

interface Cashout { payableKobo: number; reservedKobo: number; availableKobo: number; minimumPayoutKobo: number; canRequest: boolean }
interface ReferralView { cashout?: Cashout; code: string; link: string; invited: number; rewarded: number; stillInWindow: number; earnedKobo: number; bonusKobo: number; windowHours: number; dailyCap: number }

function CashOut({ c, onDone }: { c: Cashout; onDone: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ bankCode: '', accountNumber: '', accountName: '' });
  const [done, setDone] = useState(false);
  if (done) return <Notice tone="success" title="Cash-out requested">Our finance team has been told. We check the account name with your bank, then pay by bank transfer and email you.</Notice>;
  if (!c.canRequest) return <p className="text-sm text-ivory-400">Cash-out opens when you have {naira(c.minimumPayoutKobo)} available. You have {naira(c.availableKobo)}{c.reservedKobo > 0 && `, with ${naira(c.reservedKobo)} already requested`}.</p>;
  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    act.run('co', async () => {
      const d = await api<{ id: string }>('/me/payout-destinations', { method: 'POST', body: JSON.stringify(f) });
      return api('/me/payouts', { method: 'POST', body: JSON.stringify({ amountKobo: c.availableKobo, destinationId: d.id, idempotencyKey: `${d.id}-${c.availableKobo}`.slice(0, 64).padEnd(16, '0') }) });
    }, () => { setDone(true); onDone(); });
  };
  return (
    <form onSubmit={submit} className="space-y-3 rounded-md border border-ink-700 p-3">
      <p className="text-sm text-ivory-200">Cash out {naira(c.availableKobo)} to your bank account. Use an account in your own name.</p>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label="Bank code" inputMode="numeric" value={f.bankCode} onChange={(e) => setF({ ...f, bankCode: e.target.value })} hint="e.g. 058 for GTBank" required />
        <TextField label="Account number" inputMode="numeric" value={f.accountNumber} onChange={(e) => setF({ ...f, accountNumber: e.target.value })} required />
        <TextField label="Account name" value={f.accountName} onChange={(e) => setF({ ...f, accountName: e.target.value })} required />
      </div>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <Button type="submit" size="sm" loading={act.busy === 'co'}>Request cash-out</Button>
    </form>
  );
}

/** Every member's invite link and what it has earned. Shown above the timeline; numbers come from the ledger, nothing is estimated. */
export function ReferralCard() {
  const { data, reload } = useLoad<ReferralView>('/referrals/mine');
  const [copied, setCopied] = useState(false);
  if (!data) return null;
  const copy = async () => { try { await navigator.clipboard.writeText(data.link); setCopied(true); } catch { /* clipboard unavailable */ } };
  const share = async () => { try { if (navigator.share) await navigator.share({ title: 'Join me on Zeitgeist Private', url: data.link }); else await copy(); } catch { /* cancelled */ } };
  return (
    <Card className="space-y-3" aria-labelledby="ref-h">
      <h2 id="ref-h" className="font-display text-xl">Invite a friend, earn {naira(data.bonusKobo)}</h2>
      <p className="text-sm text-ivory-300">When someone joins with your link and follows a creator within {data.windowHours} hours of signing up, we credit {naira(data.bonusKobo)} to you. One reward per friend, up to {data.dailyCap} in any 24 hours. Following your own page does not count. Once you have ₦3,000 available you can cash out to your bank account.</p>
      <p className="break-all rounded-md bg-ink-800 p-3 text-sm text-champagne-400" data-testid="invite-link">{data.link}</p>
      <div className="flex flex-wrap gap-2"><Button size="sm" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</Button><Button size="sm" variant="secondary" onClick={share}>Share</Button></div>
      <p className="text-sm text-ivory-400">Invited {data.invited} · Rewarded {data.rewarded} · Waiting on a follow {data.stillInWindow} · Earned {naira(data.earnedKobo)}</p>
      {data.cashout && (data.earnedKobo > 0 || data.cashout.reservedKobo > 0) && <CashOut c={data.cashout} onDone={reload} />}
    </Card>
  );
}

export function FeedTimeline() {
  const [pages, setPages] = useState<FeedPost[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback((n: number) => {
    setLoading(true);
    api<Page>(`/feed?page=${n}&limit=12`).then((r) => { setPages((p) => (n === 1 ? r.items : [...p, ...r.items])); setMore(r.hasMore); setPage(n); setError(null); }, setError).finally(() => setLoading(false));
  }, []);
  useEffect(() => { load(1); }, [load]);
  if (error) return <ErrorNotice error={error} />;
  if (loading && !pages.length) return <Loading />;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <ReferralCard />
      <Notice tone="info" title="Editorial content">Posts here are published by the Zeitgeist team or come from Zeitgeist Circle.</Notice>
      {!pages.length && <Empty>New posts arrive every day. Check back soon.</Empty>}
      {pages.map((p) => <PostCard key={p.id} initial={p} />)}
      {more && <Button variant="secondary" onClick={() => load(page + 1)} disabled={loading}>Show more</Button>}
      <Prefs />
    </div>
  );
}

function Prefs() {
  const { data, reload } = useLoad<{ circleAlerts: boolean; dailyPrompt: boolean }>('/feed/prefs');
  const act = useAction();
  if (!data) return null;
  const set = (k: 'circleAlerts' | 'dailyPrompt') => act.run('p', () => api('/feed/prefs', { method: 'PUT', body: JSON.stringify({ ...data, [k]: !data[k] }) }), reload);
  return (
    <Card className="space-y-2 p-4 text-sm">
      <p className="eyebrow">Notifications (you choose)</p>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={data.dailyPrompt} onChange={() => set('dailyPrompt')} /> One notification a day with the daily question</label>
      <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={data.circleAlerts} onChange={() => set('circleAlerts')} /> Alerts for new issues of the series I follow</label>
    </Card>
  );
}

interface Series { slug: string; name: string; tagline: string; schedule: string; author: string; adultsOnly: boolean; accent: string; subscribeUrl: string; seriesUrl: string; issueCount: number | null; followers: number; following: boolean; locked: boolean; latest: { id: string; title: string } | null }
interface Issue { id: string; series: { slug: string; name: string; accent: string; adultsOnly: boolean }; title: string; summary: string | null; publishedOn: string | null }

export function CircleBrowser() {
  const [slug, setSlug] = useState('');
  const s = useLoad<{ series: Series[]; note: string }>('/circle/series');
  const i = useLoad<{ items: Issue[] }>(`/circle/issues${slug ? `?series=${slug}` : ''}`);
  const act = useAction();
  const follow = (x: Series) => act.run('f', () => api(`/circle/series/${x.slug}/follow`, { method: x.following ? 'DELETE' : 'POST' }), s.reload);
  const open = (body: object) => act.run('o', () => api<{ url: string }>('/circle/click', { method: 'POST', body: JSON.stringify(body) }), (r) => { window.open(r.url, '_blank', 'noopener,noreferrer'); });
  if (s.loading) return <Loading />;
  if (s.error || !s.data) return <ErrorNotice error={s.error} />;
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Notice tone="info" title="Zeitgeist Circle">{s.data.note}</Notice>
      <ul className="grid gap-4 sm:grid-cols-2">
        {s.data.series.map((x) => (
          <li key={x.slug}><Card className="h-full space-y-2 p-5" >
            <div style={{ background: accent(x.accent) }} className="h-1 w-10 rounded" aria-hidden />
            <h2 className="font-display text-lg">{x.name}</h2>
            <p className="text-sm text-ivory-400">{x.tagline}</p>
            <p className="text-xs text-ivory-400">{x.schedule} · {x.author}{x.adultsOnly && ' · 18+'}</p>
            {x.locked ? <p className="text-sm text-ivory-400">Sign in to see this adults-only series.</p> : (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => setSlug(slug === x.slug ? '' : x.slug)}>{slug === x.slug ? 'All issues' : `Issues (${x.issueCount ?? 0})`}</Button>
                <Button variant="ghost" onClick={() => follow(x)} aria-pressed={x.following}>{x.following ? 'Following' : 'Follow alerts'}</Button>
                <Button variant="ghost" onClick={() => open({ kind: 'SUBSCRIBE', seriesSlug: x.slug })}>Subscribe by email</Button>
              </div>
            )}
          </Card></li>
        ))}
      </ul>
      <section aria-label="Issues" className="space-y-3">
        <h2 className="font-display text-xl">{slug ? 'Issues in this series' : 'Latest issues'}</h2>
        {i.loading ? <Loading /> : !i.data?.items.length ? <Empty>No issues to show yet.</Empty> : i.data.items.map((x) => (
          <Card key={x.id} className="space-y-1 p-4">
            <p className="eyebrow" style={{ color: accent(x.series.accent) }}>{x.series.name}{x.publishedOn && ` · ${x.publishedOn}`}</p>
            <p className="font-display text-lg">{x.title}</p>
            {x.summary && <p className="text-sm text-ivory-400">{x.summary}</p>}
            <Button onClick={() => open({ kind: 'READ', issueId: x.id })}>Read the Full Issue</Button>
          </Card>
        ))}
      </section>
      {act.error && <p role="alert" className="text-sm text-red-400">{act.error}</p>}
    </div>
  );
}

interface AdminPost { id: string; title: string; status: string; scheduledFor: string | null; category: string; format: string }
interface AdminIssue { id: string; title: string; seriesName: string; status: string; holdReason: string | null; announceAfter: string | null; attempts: number; lastError: string | null; clicks: number; summary: string | null }
interface Overview { automationPaused: boolean; lastTick: number | string; members: Record<string, number>; posts: Record<string, number | string | null>; engagement7d: Record<string, number>; categories: Array<{ category: string; posts: number; engagementPerPost: number }>; circle: Record<string, unknown> }

export function FeedAdminConsole() {
  const ov = useLoad<Overview>('/admin/feed/overview');
  const [status, setStatus] = useState('SCHEDULED');
  const posts = useLoad<{ items: AdminPost[]; counts: Record<string, number> }>(`/admin/feed/posts?status=${status}`);
  const circle = useLoad<{ issues: AdminIssue[]; counts: Record<string, number>; logs: Array<{ id: string; status: string; startedAt: string; created?: number }>; settings: Record<string, unknown> }>('/admin/circle/overview');
  const act = useAction();
  const all = () => { ov.reload(); posts.reload(); circle.reload(); };
  const post = (path: string, body?: object) => act.run(path, () => api(path, { method: 'POST', body: body ? JSON.stringify(body) : undefined }), all);
  if (ov.loading || circle.loading) return <Loading />;
  if (ov.error || !ov.data) return <ErrorNotice error={ov.error} />;
  const o = ov.data;
  return (
    <div className="space-y-6">
      {act.error && <Notice tone="warning" title="Action failed">{act.error}</Notice>}
      <Card className="flex flex-wrap items-center gap-3 p-4">
        <p className="text-sm">Automation is <strong>{o.automationPaused ? 'paused' : 'running'}</strong>. Next scheduled: {String(o.posts.nextScheduledFor ?? 'none')}</p>
        <Button variant="secondary" onClick={() => post('/admin/feed/automation', { paused: !o.automationPaused })}>{o.automationPaused ? 'Resume' : 'Pause all'}</Button>
        <Button variant="secondary" onClick={() => post('/admin/feed/calendar/import')}>Install 30-day calendar</Button>
        <Button variant="secondary" onClick={() => post('/admin/circle/sync')}>Check Circle now</Button>
      </Card>
      <section className="grid gap-3 sm:grid-cols-4" aria-label="Key numbers">
        {([['Active today', o.members.dailyActive], ['Active this week', o.members.weeklyActive], ['Returning today', o.members.returningToday], ['Scheduled posts', o.posts.scheduled]] as Array<[string, unknown]>).map(([k, v]) => <Card key={k} className="p-4"><p className="eyebrow">{k}</p><p className="font-display text-2xl">{String(v ?? 0)}</p></Card>)}
      </section>
      <Card className="p-4"><p className="eyebrow">Best categories (30 days)</p><ul className="mt-2 text-sm">{o.categories.map((c) => <li key={c.category} className="flex justify-between"><span>{c.category}</span><span>{c.engagementPerPost} / post · {c.posts} posts</span></li>)}</ul></Card>
      <Card className="p-4 text-sm"><p className="eyebrow">Circle distribution (30 days)</p><pre className="mt-2 overflow-x-auto whitespace-pre-wrap text-xs text-ivory-400">{JSON.stringify(o.circle, null, 1)}</pre></Card>
      <section aria-label="Content calendar" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2"><h2 className="font-display text-xl">Content calendar</h2>
          {['DRAFT', 'SCHEDULED', 'PUBLISHED', 'PAUSED', 'MISSED'].map((s) => <Button key={s} variant={s === status ? 'primary' : 'ghost'} onClick={() => setStatus(s)}>{s.toLowerCase()}</Button>)}</div>
        {posts.data?.items.map((p) => (
          <Card key={p.id} className="flex flex-wrap items-center gap-2 p-3 text-sm"><span className="min-w-0 flex-1">{p.title}<span className="block text-xs text-ivory-400">{p.category} · {p.format} · {p.scheduledFor ?? ''}</span></span>
            {p.status !== 'PUBLISHED' && <Button variant="secondary" onClick={() => post(`/admin/feed/posts/${p.id}/publish`)}>Publish now</Button>}
            {p.status === 'PUBLISHED' && <Button variant="secondary" onClick={() => post(`/admin/feed/posts/${p.id}/pause`)}>Pause</Button>}
            {p.status === 'PAUSED' && <Button variant="secondary" onClick={() => post(`/admin/feed/posts/${p.id}/resume`)}>Resume</Button>}
          </Card>))}
      </section>
      <section aria-label="Circle issues" className="space-y-2">
        <h2 className="font-display text-xl">Circle issues</h2>
        {circle.data?.issues.map((i) => (
          <Card key={i.id} className="flex flex-wrap items-center gap-2 p-3 text-sm"><span className="min-w-0 flex-1">{i.seriesName}: {i.title}<span className="block text-xs text-ivory-400">{i.status}{i.holdReason ? ` · ${i.holdReason}` : ''}{i.lastError ? ` · ${i.lastError}` : ''} · {i.clicks} clicks</span></span>
            {['HELD', 'FAILED'].includes(i.status) && <Button variant="secondary" onClick={() => post(`/admin/circle/issues/${i.id}/${i.status === 'FAILED' ? 'retry' : 'approve'}`, { now: true })}>{i.status === 'FAILED' ? 'Retry' : 'Approve'}</Button>}
            {i.status === 'SCHEDULED' && <Button variant="secondary" onClick={() => post(`/admin/circle/issues/${i.id}/stop`)}>Stop</Button>}
            {i.status === 'ANNOUNCED' && <Button variant="secondary" onClick={() => post(`/admin/circle/issues/${i.id}/stop`)}>Hide</Button>}
          </Card>))}
      </section>
    </div>
  );
}
