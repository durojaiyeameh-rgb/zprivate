'use client';
import Link from 'next/link';
import { useState } from 'react';
import { Button, Card, Notice, TextField } from '@/components/ui';
import { api, apiUpload } from '@/lib/api';
import { errMsg, useAction, useLoad } from '@/lib/use-api';
import { AppealButton } from './safety';
import { Empty, ErrorNotice, Loading, StatusBadge, day, naira } from './bits';

const field = 'min-h-11 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100';
const post = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const put = <T,>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body: JSON.stringify(body) });
const toKobo = (naira: string) => Math.round(Number(naira) * 100);

// ───────────────────────── creator application ─────────────────────────
interface Draft { username: string | null; displayName: string | null; bio: string | null; tags: string[] }
interface App { creatorStatus: string | null; reviewNote?: string | null; suggestedProfile?: Draft | null; profile: { username: string; displayName: string; bio: string; tags: string[]; isListed?: boolean; openMessages?: boolean } | null }
interface Verif { id: string; kind: string; status: string; rejectionReason?: string | null }

export function CreatorApply() {
  const app = useLoad<App>('/creators/me/application');
  const ver = useLoad<Verif[]>('/identity/verifications');
  const act = useAction();
  const [p, setP] = useState({ username: '', displayName: '', bio: '' });
  const [id, setId] = useState({ legalName: '', dateOfBirth: '', idDocumentType: 'NIN', idDocumentNumber: '' });
  const [ok, setOk] = useState<string | null>(null);
  if (app.loading || ver.loading) return <Loading />;
  if (app.error) return <ErrorNotice error={app.error} />;
  const a = app.data!;
  const base = a.profile ?? a.suggestedProfile ?? null; // staff may have pre-filled a draft for a claimed page; it is only a suggestion until saved
  const identity = ver.data?.find((v) => v.kind === 'CREATOR_IDENTITY');
  const reload = () => { app.reload(); ver.reload(); };
  if (a.creatorStatus === 'APPROVED') return (
    <div className="mx-auto max-w-xl space-y-4">
      <Notice tone="success" title="You’re an approved creator">Your studio tools are open.</Notice>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <label className="flex items-start gap-3 rounded-lg border border-ink-700 bg-ink-900 p-4 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={!!a.profile?.isListed} disabled={act.busy === 'list'} onChange={(e) => act.run('list', () => put('/creators/me/listing', { listed: e.target.checked }), () => app.reload())} />
        <span><span className="block font-medium text-ivory-100">Feature me on the Private homepage</span><span className="text-ivory-400">Shows your display name, @username, short bio and up to three tags to visitors, in a rotating selection. No photos or media. You can switch it off any time.</span></span>
      </label>
      <label className="flex items-start gap-3 rounded-lg border border-ink-700 bg-ink-900 p-4 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={!!a.profile?.openMessages} disabled={act.busy === 'open'} onChange={(e) => act.run('open', () => put('/creators/me/listing', { listed: !!a.profile?.isListed, openMessages: e.target.checked }), () => app.reload())} />
        <span><span className="block font-medium text-ivory-100">Accept messages from any member</span><span className="text-ivory-400">Off by default. When on, any registered, verified adult member can message you without a membership. You can block anyone and switch this off any time.</span></span>
      </label>
    </div>
  );
  return (
    <div className="mx-auto max-w-xl space-y-8">
      <Notice tone="info" title="Creators must be verified adults">You’ll confirm your identity once. Your legal name is stored encrypted, is visible only to a small number of authorised staff, and is never shown on your public page.</Notice>
      {a.creatorStatus && <p className="text-sm text-ivory-300">Application status: <StatusBadge status={a.creatorStatus} />{a.reviewNote && <span className="mt-1 block text-ivory-400">{a.reviewNote}</span>}</p>}
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      {ok && <Notice tone="success">{ok}</Notice>}

      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act.run('app', async () => { if (!a.creatorStatus) await post('/creators/me/application'); await put('/creators/me/profile', { username: p.username || base?.username || '', displayName: p.displayName || base?.displayName || '', bio: p.bio || base?.bio || '', tags: base?.tags ?? [] }); }, () => { setOk('Profile saved.'); reload(); }); }}>
        <h2 className="font-display text-2xl">1. Your public profile</h2>
        {!a.profile && a.suggestedProfile && <Notice tone="info" title="We pre-filled this from your agreement to be listed">Check every field, change anything you like, then save. Nothing is public until you are verified and approved.</Notice>}
        <TextField label="Username" hint="3–30 letters, numbers or underscores. This is your public handle." value={p.username || base?.username || ''} onChange={(e) => setP({ ...p, username: e.target.value })} required />
        <TextField label="Display name" value={p.displayName || base?.displayName || ''} onChange={(e) => setP({ ...p, displayName: e.target.value })} required />
        <div className="space-y-1.5"><label htmlFor="bio" className="block text-sm font-medium text-ivory-200">Bio</label><textarea id="bio" rows={3} className={field} value={p.bio || base?.bio || ''} onChange={(e) => setP({ ...p, bio: e.target.value })} /></div>
        <Button type="submit" loading={act.busy === 'app'}>Save profile</Button>
      </form>

      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act.run('id', () => post('/identity/submit', { ...id, idDocumentNumber: id.idDocumentNumber || undefined }), () => { setOk('Submitted for review.'); reload(); }); }}>
        <h2 className="font-display text-2xl">2. Verify your identity</h2>
        {identity ? <p className="text-sm text-ivory-300">Verification: <StatusBadge status={identity.status} />{identity.rejectionReason && <span className="mt-1 block text-ivory-400">{identity.rejectionReason}</span>}</p> : null}
        {(!identity || identity.status === 'REJECTED') && (<>
          <TextField label="Legal name" value={id.legalName} onChange={(e) => setId({ ...id, legalName: e.target.value })} required />
          <TextField label="Date of birth" type="date" value={id.dateOfBirth} onChange={(e) => setId({ ...id, dateOfBirth: e.target.value })} required />
          <TextField label="ID type" value={id.idDocumentType} onChange={(e) => setId({ ...id, idDocumentType: e.target.value })} />
          <TextField label="ID number" value={id.idDocumentNumber} onChange={(e) => setId({ ...id, idDocumentNumber: e.target.value })} />
          <Button type="submit" loading={act.busy === 'id'}>Submit for review</Button>
        </>)}
      </form>

      {(!a.creatorStatus || a.creatorStatus === 'DRAFT' || a.creatorStatus === 'REJECTED') && a.profile && (
        <div className="space-y-3"><h2 className="font-display text-2xl">3. Submit your application</h2>
          <Button variant="metal" loading={act.busy === 'sub'} onClick={() => act.run('sub', () => post('/creators/me/application/submit'), () => { setOk('Application submitted. We’ll review it shortly.'); reload(); })}>Submit application</Button></div>)}
      {act.stepUp}
    </div>
  );
}

// ───────────────────────── tiers ─────────────────────────
interface Tier { id: string; name: string; description: string; benefits: string[]; rank: number; monthlyPriceKobo: number; annualPriceKobo: number | null; isActive: boolean }

export function TiersManager() {
  const { data, error, loading, reload } = useLoad<Tier[]>('/studio/tiers');
  const act = useAction();
  const [f, setF] = useState({ name: '', description: '', rank: '1', monthly: '', annual: '', benefits: '' });
  const create = (e: React.FormEvent) => { e.preventDefault(); act.run('new', () => post('/studio/tiers', { name: f.name, description: f.description || undefined, rank: Number(f.rank), monthlyPriceKobo: toKobo(f.monthly), ...(f.annual ? { annualPriceKobo: toKobo(f.annual) } : {}), benefits: f.benefits.split('\n').map((s) => s.trim()).filter(Boolean) }), () => { setF({ name: '', description: '', rank: '1', monthly: '', annual: '', benefits: '' }); reload(); }); };
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <Notice tone="info">Higher-ranked tiers include everything in lower ones. Changing a price affects new and renewing members; people already paid up keep what they paid for. You can have up to 5 active tiers.</Notice>
      {loading ? <Loading /> : error ? <ErrorNotice error={error} /> : !data?.length ? <Empty>No tiers yet. Create your first below.</Empty> : (
        <ul className="grid gap-4 sm:grid-cols-2">{data.map((t) => (
          <li key={t.id}><Card className="space-y-2 p-4"><div className="flex items-center justify-between"><h3 className="font-display text-xl">{t.name}</h3><StatusBadge status={t.isActive ? 'ACTIVE' : 'ARCHIVED'} /></div>
            <p className="text-sm text-ivory-300">Rank {t.rank} · {naira(t.monthlyPriceKobo)}/month{t.annualPriceKobo ? ` · ${naira(t.annualPriceKobo)}/year` : ''}</p>
            <Button size="sm" variant="secondary" loading={act.busy === t.id} onClick={() => act.run(t.id, () => put(`/studio/tiers/${t.id}`, { isActive: !t.isActive }), reload)}>{t.isActive ? 'Stop offering' : 'Offer again'}</Button></Card></li>))}</ul>)}
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <form onSubmit={create} className="space-y-4"><h2 className="font-display text-2xl">New tier</h2>
        <TextField label="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required />
        <TextField label="Short description" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        <div className="grid gap-4 sm:grid-cols-3">
          <TextField label="Rank (1–10)" type="number" min={1} max={10} value={f.rank} onChange={(e) => setF({ ...f, rank: e.target.value })} required />
          <TextField label="Monthly price (₦)" type="number" min={500} value={f.monthly} onChange={(e) => setF({ ...f, monthly: e.target.value })} required hint="From ₦500" />
          <TextField label="Yearly price (₦)" type="number" min={500} value={f.annual} onChange={(e) => setF({ ...f, annual: e.target.value })} hint="Optional" />
        </div>
        <div className="space-y-1.5"><label htmlFor="ben" className="block text-sm font-medium text-ivory-200">Benefits (one per line)</label><textarea id="ben" rows={3} className={field} value={f.benefits} onChange={(e) => setF({ ...f, benefits: e.target.value })} /></div>
        <Button type="submit" loading={act.busy === 'new'}>Create tier</Button></form>
      {act.stepUp}
    </div>
  );
}

// ───────────────────────── content ─────────────────────────
interface Content { id: string; type: string; title: string; classification: string; status: string; rightsComplete: boolean; takedownReason: string | null }
const TYPES = ['PHOTO', 'VIDEO', 'AUDIO', 'TEXT', 'GALLERY'];
const CLASSES: Array<[string, string]> = [['GENERAL', 'General — suitable for everyone'], ['SUGGESTIVE', 'Suggestive'], ['SENSUAL', 'Sensual — adults only'], ['EXPLICIT', 'Explicit — adults only']];

export function ContentManager() {
  const list = useLoad<Content[]>('/studio/content');
  const tiers = useLoad<Tier[]>('/studio/tiers');
  const act = useAction();
  const [f, setF] = useState({ type: 'PHOTO', title: '', body: '', classification: 'GENERAL' });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <p className="text-sm text-ivory-300">Posts can be unlocked by a membership tier. <Link href="/studio/tiers" className="text-champagne-400 hover:underline">Manage your tiers</Link>.</p>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); act.run('new', () => post<{ id: string }>('/studio/content', { ...f, body: f.body || undefined }), (r) => { setF({ ...f, title: '', body: '' }); setOpen(r.id); list.reload(); }); }}>
        <h2 className="font-display text-2xl">New post</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><label htmlFor="ct" className="block text-sm font-medium text-ivory-200">Type</label><select id="ct" className={field} value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{TYPES.map((t) => <option key={t} value={t}>{t.toLowerCase()}</option>)}</select></div>
          <div className="space-y-1.5"><label htmlFor="cc" className="block text-sm font-medium text-ivory-200">Content rating</label><select id="cc" className={field} value={f.classification} onChange={(e) => setF({ ...f, classification: e.target.value })}>{CLASSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        </div>
        <TextField label="Title" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} required />
        {f.type === 'TEXT' && <div className="space-y-1.5"><label htmlFor="cb" className="block text-sm font-medium text-ivory-200">Text</label><textarea id="cb" rows={5} className={field} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></div>}
        {act.error && <Notice tone="danger">{act.error}</Notice>}
        <Button type="submit" loading={act.busy === 'new'}>Create draft</Button>
      </form>
      <section aria-labelledby="yp" className="space-y-3"><h2 id="yp" className="font-display text-2xl">Your posts</h2>
        {list.loading ? <Loading /> : list.error ? <ErrorNotice error={list.error} /> : !list.data?.length ? <Empty>Nothing yet.</Empty> : (
          <ul className="space-y-3">{list.data.map((c) => (
            <li key={c.id}><Card className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{c.title}</p><p className="text-xs text-ivory-400">{c.type.toLowerCase()} · {c.classification.toLowerCase()}</p></div><StatusBadge status={c.status} /></div>
              {(c.status === 'TAKEN_DOWN' || c.status === 'REJECTED') && <AppealButton contentId={c.id} />}
              {c.takedownReason && <Notice tone="danger" title="Removed by moderation">{c.takedownReason}</Notice>}
              {['DRAFT', 'CHANGES_REQUESTED'].includes(c.status) && <Button size="sm" variant="secondary" onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Close' : 'Edit & submit'}</Button>}
              {open === c.id && <ContentEditor c={c} tiers={tiers.data ?? []} onChange={list.reload} />}
              {['PUBLISHED', 'SCHEDULED'].includes(c.status) && <Button size="sm" variant="ghost" loading={act.busy === `a${c.id}`} onClick={() => act.run(`a${c.id}`, () => post(`/studio/content/${c.id}/archive`), list.reload)}>Archive</Button>}
            </Card></li>))}</ul>)}
      </section>
      {act.stepUp}
    </div>
  );
}

function ContentEditor({ c, tiers, onChange }: { c: Content; tiers: Tier[]; onChange: () => void }) {
  const act = useAction();
  const [msg, setMsg] = useState<string | null>(null);
  const [kinds, setKinds] = useState<Record<string, boolean>>({ FOLLOWERS: true });
  const [tierId, setTierId] = useState('');
  const [price, setPrice] = useState('');
  const [rights, setRights] = useState({ own: false, adults: false });
  const [uploading, setUploading] = useState(false);
  const restricted = c.classification !== 'GENERAL';

  async function onFile(file: File) {
    setUploading(true); act.setError(null); setMsg(null);
    try {
      const s = await post<{ uploadId: string }>('/media/uploads', { mimeType: file.type, sizeBytes: file.size, contentId: c.id });
      const up = await apiUpload<{ assetId: string; status: string }>(`/media/uploads/${s.uploadId}`, file, file.type);
      await post(`/studio/content/${c.id}/media/${up.assetId}`);
      setMsg(up.status === 'READY' ? 'File attached.' : 'File attached. It will be checked before you can submit.');
    } catch (e) { act.setError(errMsg(e)); } finally { setUploading(false); }
  }
  const saveAccess = () => act.run('acc', () => {
    const rules = [...(kinds.PUBLIC_PREVIEW ? [{ kind: 'PUBLIC_PREVIEW' }] : []), ...(kinds.FOLLOWERS ? [{ kind: 'FOLLOWERS' }] : []), ...(kinds.TIER && tierId ? [{ kind: 'TIER', tierId }] : []), ...(kinds.PURCHASE ? [{ kind: 'PURCHASE' }] : [])];
    return put(`/studio/content/${c.id}/access`, { rules, ...(kinds.PURCHASE ? { priceKobo: toKobo(price) } : {}) });
  }, () => setMsg('Who can view this: saved.'));
  return (
    <div className="space-y-6 border-t border-ink-700 pt-4">
      {act.error && <Notice tone="danger">{act.error}</Notice>}{msg && <Notice tone="success">{msg}</Notice>}
      {c.type !== 'TEXT' && <div className="space-y-1.5"><label htmlFor={`f${c.id}`} className="block text-sm font-medium text-ivory-200">1. Add your file</label>
        <input id={`f${c.id}`} type="file" disabled={uploading} accept="image/jpeg,image/png,image/webp,audio/mpeg,audio/mp4,video/mp4" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} className="block w-full text-sm text-ivory-300 file:mr-3 file:min-h-10 file:rounded-md file:border-0 file:bg-ink-700 file:px-4 file:text-ivory-100" />
        <p className="text-xs text-ivory-400">JPEG, PNG or WebP images; MP3/M4A audio; MP4 video.{uploading && ' Uploading…'}</p></div>}
      <fieldset className="space-y-2"><legend className="text-sm font-medium text-ivory-200">2. Who can view this</legend>
        {!restricted && <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={!!kinds.PUBLIC_PREVIEW} onChange={(e) => setKinds({ ...kinds, PUBLIC_PREVIEW: e.target.checked })} /> Everyone (public preview)</label>}
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={!!kinds.FOLLOWERS} onChange={(e) => setKinds({ ...kinds, FOLLOWERS: e.target.checked })} /> My followers</label>
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={!!kinds.TIER} onChange={(e) => setKinds({ ...kinds, TIER: e.target.checked })} /> Members of a tier</label>
        {kinds.TIER && <select aria-label="Tier" className={field} value={tierId} onChange={(e) => setTierId(e.target.value)}><option value="">Choose a tier…</option>{tiers.filter((t) => t.isActive).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>}
        <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" checked={!!kinds.PURCHASE} onChange={(e) => setKinds({ ...kinds, PURCHASE: e.target.checked })} /> Anyone who buys it once</label>
        {kinds.PURCHASE && <TextField label="Price (₦)" type="number" min={100} value={price} onChange={(e) => setPrice(e.target.value)} />}
        <Button size="sm" variant="secondary" loading={act.busy === 'acc'} onClick={saveAccess}>Save</Button></fieldset>
      <fieldset className="space-y-2"><legend className="text-sm font-medium text-ivory-200">3. Rights and consent {c.rightsComplete && <StatusBadge status="COMPLETED" />}</legend>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={rights.own} onChange={(e) => setRights({ ...rights, own: e.target.checked })} /> I own all rights to this content.</label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={rights.adults} onChange={(e) => setRights({ ...rights, adults: e.target.checked })} /> Everyone shown or heard is a verified adult (18+) who agreed to being recorded and to this being published.</label>
        <Button size="sm" variant="secondary" disabled={!rights.own || !rights.adults} loading={act.busy === 'rt'} onClick={() => act.run('rt', () => post(`/studio/content/${c.id}/rights`, { ownsRights: true, allParticipantsAdultAndConsented: true }), () => { setMsg('Declaration recorded.'); onChange(); })}>Confirm declaration</Button></fieldset>
      <Button variant="metal" loading={act.busy === 'sb'} onClick={() => act.run('sb', () => post(`/studio/content/${c.id}/submit`), () => { setMsg('Submitted for review.'); onChange(); })}>4. Submit for review</Button>
      {act.stepUp}
    </div>
  );
}

// ───────────────────────── earnings & payouts ─────────────────────────
interface Earn { payableKobo: number; reservedKobo: number; availableKobo: number; minimumPayoutKobo: number; canRequest: boolean }
interface Dest { id: string; bankCode: string; accountNumberMasked: string; isVerified: boolean }
interface Payout { id: string; amountKobo: number; status: string; requestedAt: string; paidAt: string | null; failureReason: string | null }

export function EarningsPanel() {
  const e = useLoad<Earn>('/studio/earnings');
  const d = useLoad<Dest[]>('/studio/payout-destinations');
  const p = useLoad<Payout[]>('/studio/payouts');
  const act = useAction();
  const [nd, setNd] = useState({ bankCode: '', accountNumber: '', accountName: '' });
  const [amt, setAmt] = useState('');
  const [dest, setDest] = useState('');
  const reload = () => { e.reload(); d.reload(); p.reload(); };
  if (e.loading) return <Loading />;
  if (e.error) return <ErrorNotice error={e.error} />;
  const ea = e.data!;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <dl className="grid gap-4 sm:grid-cols-3">
        {[['Available', ea.availableKobo], ['Awaiting payout', ea.reservedKobo], ['Total owed to you', ea.payableKobo]].map(([k, v]) => <Card key={k as string} className="p-4"><dt className="text-sm text-ivory-400">{k}</dt><dd className="mt-1 font-display text-2xl text-champagne-300">{naira(v as number)}</dd></Card>)}
      </dl>
      <p className="text-sm text-ivory-400">Earnings are shown after Zeitgeist’s commission. Minimum payout {naira(ea.minimumPayoutKobo)}. Payouts are sent by bank transfer after our finance team approves them.</p>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <section className="space-y-3"><h2 className="font-display text-2xl">Bank accounts</h2>
        {d.data?.length ? <ul className="space-y-2">{d.data.map((x) => <li key={x.id} className="flex items-center justify-between rounded-md border border-ink-700 p-3 text-sm"><span>Bank {x.bankCode} · {x.accountNumberMasked}</span><span className="flex items-center gap-2">{x.isVerified ? <StatusBadge status="APPROVED" /> : <span className="text-ivory-400">awaiting verification</span>}<Button size="sm" variant="ghost" onClick={() => act.run(`rm${x.id}`, () => post(`/studio/payout-destinations/${x.id}/remove`), reload)}>Remove</Button></span></li>)}</ul> : <Empty>Add a bank account to receive payouts.</Empty>}
        <form className="grid gap-3 sm:grid-cols-3" onSubmit={(ev) => { ev.preventDefault(); act.run('ad', () => post('/studio/payout-destinations', nd), () => { setNd({ bankCode: '', accountNumber: '', accountName: '' }); reload(); }); }}>
          <TextField label="Bank code" inputMode="numeric" value={nd.bankCode} onChange={(x) => setNd({ ...nd, bankCode: x.target.value })} hint="e.g. 090267 for Kuda" required />
          <TextField label="Account number" inputMode="numeric" maxLength={10} value={nd.accountNumber} onChange={(x) => setNd({ ...nd, accountNumber: x.target.value })} required />
          <TextField label="Account name" value={nd.accountName} onChange={(x) => setNd({ ...nd, accountName: x.target.value })} required />
          <Button type="submit" variant="secondary" loading={act.busy === 'ad'}>Add account</Button></form></section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Request a payout</h2>
        <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end" onSubmit={(ev) => { ev.preventDefault(); act.run('po', () => post('/studio/payouts', { destinationId: dest, amountKobo: toKobo(amt) }), () => { setAmt(''); reload(); }); }}>
          <div className="space-y-1.5"><label htmlFor="pd" className="block text-sm font-medium text-ivory-200">To</label><select id="pd" required className={field} value={dest} onChange={(x) => setDest(x.target.value)}><option value="">Choose…</option>{d.data?.filter((x) => x.isVerified).map((x) => <option key={x.id} value={x.id}>{x.accountNumberMasked}</option>)}</select></div>
          <TextField label="Amount (₦)" type="number" min={ea.minimumPayoutKobo / 100} value={amt} onChange={(x) => setAmt(x.target.value)} required />
          <Button type="submit" variant="metal" disabled={!ea.canRequest} loading={act.busy === 'po'}>Request</Button></form>
        {!ea.canRequest && <p className="text-sm text-ivory-400">You can request a payout once your available balance reaches {naira(ea.minimumPayoutKobo)}.</p>}
        {p.data?.length ? <ul className="space-y-2">{p.data.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-ink-700 p-3 text-sm"><span>{naira(x.amountKobo)} · {day(x.requestedAt)}{x.failureReason && <span className="block text-xs text-ivory-400">{x.failureReason}</span>}</span><span className="flex items-center gap-2"><StatusBadge status={x.status} />{x.status === 'REQUESTED' && <Button size="sm" variant="ghost" onClick={() => act.run(`cx${x.id}`, () => post(`/studio/payouts/${x.id}/cancel`), reload)}>Cancel</Button>}</span></li>)}</ul> : null}</section>
      {act.stepUp}
    </div>
  );
}
