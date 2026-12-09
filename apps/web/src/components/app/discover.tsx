'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, Notice } from '@/components/ui';
import { API_BASE, api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Instructions, Loading, PaymentInstructions, naira } from './bits';
import { useOptionalSession } from './Gate';
import { MessageCreator, ReportButton } from './safety';

interface FeedItem { id: string; type: string; title: string; publishedAt: string; creator: { username: string; displayName: string } }

export function DiscoverFeed() {
  const { data, error, loading } = useLoad<FeedItem[]>('/content/public');
  if (loading) return <Loading />;
  if (error) return <ErrorNotice error={error} />;
  if (!data?.length) return <Empty>Nothing has been published for everyone to see yet. Creators choose what they preview publicly — most work is for members.</Empty>;
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {data.map((c) => (
        <li key={c.id}>
          <Link href={`/c/${c.id}`} className="block rounded-lg border border-ink-700 bg-ink-850 p-5 transition-colors hover:border-champagne-500/60">
            <p className="eyebrow">{c.type.toLowerCase()}</p>
            <p className="mt-1 font-display text-xl">{c.title}</p>
            <p className="mt-2 text-sm text-ivory-400">by {c.creator.displayName} · @{c.creator.username}</p>
          </Link>
        </li>
      ))}
    </ul>
  );
}

interface View {
  id: string; type: string; title: string; classification: string; access: 'OWNER' | 'GRANTED' | 'LOCKED' | 'AGE_REQUIRED';
  creator: { username: string; displayName: string } | null; body?: string | null;
  media?: Array<{ id: string; kind: string; mimeType: string; url: string | null }>;
  unlock?: { kinds: string[]; priceKobo: number | null } | null;
}

export function ContentView({ id }: { id: string }) {
  const { data, error, loading, reload } = useLoad<View>(`/content/${id}`);
  const me = useOptionalSession();
  const act = useAction();
  const [pay, setPay] = useState<Instructions | null>(null);
  if (loading) return <Loading />;
  if (error) return <Notice tone="info" title="Not available">This item doesn’t exist or isn’t available to you.</Notice>;
  if (!data) return null;
  const buy = () => act.run('buy', () => api<Instructions>('/billing/purchases', { method: 'POST', body: JSON.stringify({ contentId: id }) }), setPay);
  const sent = () => pay && act.run('sent', () => api(`/billing/payments/${pay.paymentId}/sent`, { method: 'POST' }), () => setPay({ ...pay, status: 'PENDING' }));
  return (
    <article className="mx-auto max-w-2xl space-y-5">
      <header>
        <p className="eyebrow">{data.type.toLowerCase()}{data.classification !== 'GENERAL' && ' · adults only'}</p>
        <h1 className="mt-1 text-3xl">{data.title}</h1>
        {data.creator && <p className="mt-1 text-sm text-ivory-400">by <Link className="text-champagne-400 hover:underline" href={`/u/${data.creator.username}`}>{data.creator.displayName}</Link></p>}
      </header>
      {(data.access === 'GRANTED' || data.access === 'OWNER') && (
        <div className="space-y-4">
          {data.media?.map((m) => !m.url ? null : m.kind === 'IMAGE'
            // eslint-disable-next-line @next/next/no-img-element
            ? <img key={m.id} src={`${API_BASE}${m.url}`} alt={data.title} className="w-full rounded-lg border border-ink-700" />
            : m.kind === 'VIDEO' ? <video key={m.id} controls playsInline src={`${API_BASE}${m.url}`} className="w-full rounded-lg border border-ink-700" />
            : <audio key={m.id} controls src={`${API_BASE}${m.url}`} className="w-full" />)}
          {data.body && <p className="whitespace-pre-wrap text-ivory-100">{data.body}</p>}
        </div>
      )}
      {data.access === 'AGE_REQUIRED' && (
        <Notice tone="warning" title="Adults only" action={!me && <Link href="/login" className="text-champagne-400 hover:underline">Sign in</Link>}>
          {me ? 'Confirm you are 18 or over on your account to view this.' : 'Sign in and confirm you are 18 or over to view this.'}
        </Notice>
      )}
      {data.access === 'LOCKED' && (
        <Card className="space-y-4">
          <h2 className="font-display text-xl">Members only</h2>
          <p className="text-sm text-ivory-300">Unlock this by joining a membership{data.unlock?.priceKobo ? ` or buying it once for ${naira(data.unlock.priceKobo)}` : ''}.</p>
          {!me && <Notice tone="info" action={<Link href="/login" className="text-champagne-400 hover:underline">Sign in</Link>}>Sign in to subscribe or buy.</Notice>}
          <div className="flex flex-wrap gap-3">
            {data.creator && <Link href={`/u/${data.creator.username}`} className="inline-flex min-h-11 items-center rounded-md border border-ink-600 bg-ink-800 px-5 text-sm hover:border-ivory-400">See memberships</Link>}
            {me && data.unlock?.priceKobo && !pay && <Button variant="metal" onClick={buy} loading={act.busy === 'buy'}>Buy for {naira(data.unlock.priceKobo)}</Button>}
          </div>
          {act.error && <Notice tone="danger">{act.error}</Notice>}
          {pay && <PaymentInstructions i={pay} onSent={sent} sending={act.busy === 'sent'} />}
          {pay && <Button variant="ghost" onClick={reload}>I’ve been confirmed — refresh</Button>}
        </Card>
      )}
      <ReportButton targetType="CONTENT" targetId={id} label="Report this content" />
      {act.stepUp}
    </article>
  );
}

interface Profile { username: string; displayName: string; bio: string; tags: string[]; followerCount: number; openMessages?: boolean; unclaimed?: boolean }
interface Tier { id: string; name: string; description: string; benefits: string[]; monthlyPriceKobo: number; annualPriceKobo: number | null }

/** A page staff listed with the creator's agreement. Text only; no memberships, followers or messaging until the creator claims it and is verified. */
function UnclaimedPage({ p }: { p: Profile }) {
  const [state, setState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  async function claim() {
    setState('busy');
    try { await api('/listings/claim-request', { method: 'POST', body: JSON.stringify({ username: p.username }) }); setState('sent'); } catch { setState('error'); }
  }
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header><p className="eyebrow">@{p.username}</p><h1 className="mt-1 text-4xl">{p.displayName}</h1>{p.bio && <p className="mt-3 text-ivory-200">{p.bio}</p>}
        {p.tags.length > 0 && <p className="mt-3 text-sm text-ivory-400">{p.tags.map((t) => `#${t}`).join('  ')}</p>}</header>
      <Notice tone="info" title="This page has not been claimed yet">This creator agreed to be listed. They have not yet confirmed their email or been verified as an adult, so there are no memberships, messages or content here. Verified creators are marked as such in the directory.</Notice>
      <section className="space-y-3"><h2 className="font-display text-2xl">Is this you?</h2>
        <p className="text-sm text-ivory-300">We email a link to the address we hold for this page. Open it, create your account, and once a person has checked that you are 18 or over you can edit this page yourself.</p>
        {state === 'sent' ? <p role="status" className="text-sm text-ivory-200">We emailed a claim link to the address we hold for this page. Check your inbox.</p>
          : <Button variant="metal" loading={state === 'busy'} onClick={claim}>This is me: claim this page</Button>}
        {state === 'error' && <p role="alert" className="text-sm text-ivory-300">Something went wrong. Try again in a moment.</p>}
        <p className="text-sm text-ivory-400">Would rather not be listed? Write to circle@zeitgeist.ng and this page comes down.</p></section>
      <p className="text-sm"><Link className="text-champagne-400 hover:underline" href="/creators/directory">← Creator directory</Link></p>
    </div>
  );
}

/** Follow or unfollow. Following is free and is what completes an invited friend's first-day reward. */
function FollowButton({ username, onCount }: { username: string; onCount: (n: number) => void }) {
  const mine = useLoad<{ usernames: string[] }>('/me/following');
  const act = useAction();
  const [on, setOn] = useState<boolean | null>(null);
  const following = on ?? mine.data?.usernames.includes(username) ?? false;
  const toggle = () => act.run('f', () => api<{ followerCount: number }>(`/creators/${encodeURIComponent(username)}/follow`, { method: following ? 'DELETE' : 'POST' }), (r) => { setOn(!following); onCount(r.followerCount); });
  return (<span className="inline-flex flex-col"><Button size="sm" variant={following ? 'secondary' : 'primary'} onClick={toggle} loading={act.busy === 'f'} aria-pressed={following}>{following ? 'Following' : 'Follow'}</Button>{act.error && <span role="alert" className="text-xs text-red-400">{act.error}</span>}</span>);
}

export function CreatorPage({ username }: { username: string }) {
  const prof = useLoad<Profile>(`/creators/${encodeURIComponent(username)}`);
  const tiers = useLoad<Tier[]>(`/creators/${encodeURIComponent(username)}/tiers`);
  const me = useOptionalSession();
  const act = useAction();
  const [pay, setPay] = useState<Instructions | null>(null);
  const [count, setCount] = useState<number | null>(null);
  if (prof.loading) return <Loading />;
  if (prof.error || !prof.data) return <Notice tone="info" title="Creator not found">This profile doesn’t exist or isn’t public.</Notice>;
  const p = prof.data;
  if (p.unclaimed) return <UnclaimedPage p={p} />;
  const subscribe = (tierId: string, interval: 'MONTHLY' | 'ANNUAL') => act.run(`${tierId}${interval}`, () => api<Instructions>('/billing/subscriptions', { method: 'POST', body: JSON.stringify({ tierId, interval }) }), setPay);
  const sent = () => pay && act.run('sent', () => api(`/billing/payments/${pay.paymentId}/sent`, { method: 'POST' }), () => setPay({ ...pay, status: 'PENDING' }));
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <header><p className="eyebrow">@{p.username}</p><h1 className="mt-1 text-4xl">{p.displayName}</h1>{p.bio && <p className="mt-3 text-ivory-200">{p.bio}</p>}<p className="mt-2 text-sm text-ivory-400">{count ?? p.followerCount} followers</p></header>
      <div className="flex flex-wrap items-center gap-4">{me && <FollowButton username={p.username} onCount={setCount} />}<MessageCreator username={p.username} /><ReportButton targetType="CREATOR" username={p.username} label="Report this creator" /></div>
      <section aria-labelledby="tiers-h" className="space-y-4">
        <h2 id="tiers-h" className="font-display text-2xl">Memberships</h2>
        {tiers.loading ? <Loading /> : !tiers.data?.length ? <Empty>This creator hasn’t opened memberships yet.</Empty> : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {tiers.data.map((t) => (
              <li key={t.id}><Card className="space-y-3">
                <h3 className="font-display text-xl">{t.name}</h3>
                {t.description && <p className="text-sm text-ivory-300">{t.description}</p>}
                {t.benefits.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-ivory-200">{t.benefits.map((b) => <li key={b}>{b}</li>)}</ul>}
                <p className="text-lg text-champagne-300">{naira(t.monthlyPriceKobo)}<span className="text-sm text-ivory-400"> / month</span></p>
                {me ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="metal" size="sm" onClick={() => subscribe(t.id, 'MONTHLY')} loading={act.busy === `${t.id}MONTHLY`}>Join monthly</Button>
                    {t.annualPriceKobo && <Button variant="secondary" size="sm" onClick={() => subscribe(t.id, 'ANNUAL')} loading={act.busy === `${t.id}ANNUAL`}>{naira(t.annualPriceKobo)} / year</Button>}
                  </div>
                ) : <Link href="/login" className="text-sm text-champagne-400 hover:underline">Sign in to join</Link>}
              </Card></li>
            ))}
          </ul>
        )}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        {pay && <PaymentInstructions i={pay} onSent={sent} sending={act.busy === 'sent'} />}
        {pay && <p className="text-sm text-ivory-400">Track this payment any time under <Link className="text-champagne-400 hover:underline" href="/billing">Billing</Link>.</p>}
      </section>
      {act.stepUp}
    </div>
  );
}
