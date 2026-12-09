'use client';
import { useState } from 'react';
import { Button, Card, Notice, TextField } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Loading, StatusBadge, day, naira } from './bits';

const post = <T,>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
const field = 'min-h-11 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100';
const toKobo = (n: string) => Math.round(Number(n) * 100);

interface PendingPay { id: string; reference: string; amountKobo: number; purpose: string; status: string; createdAt: string; claimedSent: boolean }
interface QPayout { id: string; amountKobo: number; status: string; ownerType: string; requestedAt: string }
interface Unver { id: string; ownerType: string; bankCode: string; createdAt: string }
interface Ledger { accounts: Array<{ code: string; type: string; balanceKobo: number }>; totalDebitKobo: number; totalCreditKobo: number; balanced: boolean }
interface Transfer { accountNumber: string; accountName: string; bankCode: string; amountKobo: number }

export function FinanceConsole() {
  const pend = useLoad<PendingPay[]>('/admin/finance/payments/pending');
  const pays = useLoad<QPayout[]>('/admin/finance/payouts');
  const unv = useLoad<Unver[]>('/admin/finance/payout-destinations/unverified');
  const led = useLoad<Ledger>('/admin/finance/ledger');
  const act = useAction();
  const [form, setForm] = useState<Record<string, { ref: string; amount: string; reason: string }>>({});
  const [transfer, setTransfer] = useState<Record<string, Transfer>>({});
  const get = (id: string) => form[id] ?? { ref: '', amount: '', reason: '' };
  const set = (id: string, patch: Partial<{ ref: string; amount: string; reason: string }>) => setForm({ ...form, [id]: { ...get(id), ...patch } });
  const reloadAll = () => { pend.reload(); pays.reload(); unv.reload(); led.reload(); };
  return (
    <div className="mx-auto max-w-4xl space-y-10">
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <section className="space-y-3"><h2 className="font-display text-2xl">Payments awaiting confirmation</h2>
        <p className="text-sm text-ivory-400">Confirm only when your bank statement shows a credit with this exact reference and amount. Enter the bank’s own transaction reference.</p>
        {pend.loading ? <Loading /> : pend.error ? <ErrorNotice error={pend.error} /> : !pend.data?.length ? <Empty>Nothing waiting.</Empty> : (
          <ul className="space-y-3">{pend.data.map((p) => { const g = get(p.id); return (
            <li key={p.id}><Card className="space-y-3 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><p><span className="font-mono text-sm">{p.reference}</span> · <strong>{naira(p.amountKobo)}</strong> · {p.purpose.toLowerCase().replace('_', ' ')}</p><span className="flex items-center gap-2 text-xs text-ivory-400">{day(p.createdAt)}{p.claimedSent && <StatusBadge status="PENDING" />}</span></div>
              <div className="grid gap-3 sm:grid-cols-3">
                <TextField label="Bank reference" value={g.ref} onChange={(e) => set(p.id, { ref: e.target.value })} />
                <TextField label="Amount received (₦)" type="number" step="0.01" value={g.amount} onChange={(e) => set(p.id, { amount: e.target.value })} />
                <TextField label="Reason (to reject)" value={g.reason} onChange={(e) => set(p.id, { reason: e.target.value })} />
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="metal" disabled={!g.ref || !g.amount} loading={act.busy === `ok${p.id}`} onClick={() => act.run(`ok${p.id}`, () => post(`/admin/finance/payments/${p.id}/confirm`, { bankReference: g.ref, receivedKobo: toKobo(g.amount) }), reloadAll)}>Confirm payment</Button>
                <Button size="sm" variant="danger" disabled={g.reason.length < 5} loading={act.busy === `no${p.id}`} onClick={() => act.run(`no${p.id}`, () => post(`/admin/finance/payments/${p.id}/reject`, { reason: g.reason }), reloadAll)}>Reject</Button>
              </div></Card></li>); })}</ul>)}
      </section>

      <section className="space-y-3"><h2 className="font-display text-2xl">Bank accounts to verify</h2>
        {unv.data?.length ? <ul className="space-y-2">{unv.data.map((d) => <li key={d.id} className="flex items-center justify-between rounded-md border border-ink-700 p-3 text-sm"><span>{d.ownerType.toLowerCase()} · bank {d.bankCode} · added {day(d.createdAt)}</span><Button size="sm" variant="secondary" loading={act.busy === `v${d.id}`} onClick={() => act.run(`v${d.id}`, () => post(`/admin/finance/payout-destinations/${d.id}/verify`, { accountNameConfirmed: true }), reloadAll)}>Name matches — verify</Button></li>)}</ul> : <Empty>None waiting.</Empty>}</section>

      <section className="space-y-3"><h2 className="font-display text-2xl">Payouts</h2>
        {!pays.data?.length ? <Empty>No payouts in the queue.</Empty> : <ul className="space-y-3">{pays.data.map((p) => { const g = get(p.id); const t = transfer[p.id]; return (
          <li key={p.id}><Card className="space-y-3 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><p><strong>{naira(p.amountKobo)}</strong> · {p.ownerType.toLowerCase()} · requested {day(p.requestedAt)}</p><StatusBadge status={p.status} /></div>
            {p.status === 'REQUESTED' && <div className="flex flex-wrap gap-2"><Button size="sm" variant="metal" loading={act.busy === `ap${p.id}`} onClick={() => act.run(`ap${p.id}`, () => post(`/admin/finance/payouts/${p.id}/approve`), reloadAll)}>Approve</Button>
              <input aria-label="Reason" placeholder="Reason to reject" className={`${field} max-w-xs`} value={g.reason} onChange={(e) => set(p.id, { reason: e.target.value })} />
              <Button size="sm" variant="danger" disabled={g.reason.length < 5} onClick={() => act.run(`rj${p.id}`, () => post(`/admin/finance/payouts/${p.id}/reject`, { reason: g.reason }), reloadAll)}>Reject</Button></div>}
            {p.status === 'APPROVED' && <div className="space-y-3">
              {!t ? <Button size="sm" variant="secondary" loading={act.busy === `td${p.id}`} onClick={() => act.run(`td${p.id}`, () => api<Transfer>(`/admin/finance/payouts/${p.id}/transfer-details`), (r) => setTransfer({ ...transfer, [p.id]: r }))}>Show bank details (logged)</Button>
                : <p className="rounded-md bg-ink-900 p-3 text-sm">Send {naira(t.amountKobo)} to <strong>{t.accountName}</strong> · {t.accountNumber} · bank {t.bankCode}</p>}
              <div className="flex flex-wrap items-end gap-2"><TextField label="Bank transfer reference" value={g.ref} onChange={(e) => set(p.id, { ref: e.target.value })} />
                <Button size="sm" variant="metal" disabled={!t || g.ref.length < 6} loading={act.busy === `pd${p.id}`} onClick={() => act.run(`pd${p.id}`, () => post(`/admin/finance/payouts/${p.id}/paid`, { bankReference: g.ref }), reloadAll)}>Mark as paid</Button>
                <Button size="sm" variant="danger" disabled={g.reason.length < 5} onClick={() => act.run(`pf${p.id}`, () => post(`/admin/finance/payouts/${p.id}/failed`, { reason: g.reason }), reloadAll)}>Transfer failed</Button></div>
              <TextField label="Reason (if failed)" value={g.reason} onChange={(e) => set(p.id, { reason: e.target.value })} /></div>}
          </Card></li>); })}</ul>}</section>

      <section className="space-y-3"><h2 className="font-display text-2xl">Ledger</h2>
        {led.data && <><Notice tone={led.data.balanced ? 'success' : 'danger'} title={led.data.balanced ? 'Ledger is balanced' : 'LEDGER IS NOT BALANCED — stop and investigate'}>Debits {naira(led.data.totalDebitKobo)} · credits {naira(led.data.totalCreditKobo)}</Notice>
          <div className="overflow-x-auto rounded-lg border border-ink-700"><table className="w-full min-w-[28rem] text-left text-sm"><caption className="sr-only">Ledger balances</caption><thead className="bg-ink-900 text-ivory-400"><tr><th scope="col" className="p-3">Account</th><th scope="col" className="p-3">Type</th><th scope="col" className="p-3 text-right">Balance</th></tr></thead>
            <tbody>{led.data.accounts.map((a) => <tr key={a.code} className="border-t border-ink-700"><td className="p-3 font-mono text-xs">{a.code}</td><td className="p-3">{a.type.toLowerCase()}</td><td className="p-3 text-right">{naira(a.balanceKobo)}</td></tr>)}</tbody></table></div></>}</section>
      {act.stepUp}
    </div>
  );
}

interface Q { id: string; type: string; title: string; classification: string; creatorAccountId: string }
export function ModerationConsole() {
  const q = useLoad<Q[]>('/admin/moderation/content');
  const act = useAction();
  const [reason, setReason] = useState<Record<string, string>>({});
  const [take, setTake] = useState({ id: '', reason: '' });
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <section className="space-y-3"><h2 className="font-display text-2xl">Awaiting review</h2>
        {q.loading ? <Loading /> : q.error ? <ErrorNotice error={q.error} /> : !q.data?.length ? <Empty>The queue is clear.</Empty> : <ul className="space-y-3">{q.data.map((c) => (
          <li key={c.id}><Card className="space-y-3 p-4"><div className="flex items-center justify-between"><p className="font-medium">{c.title}</p><span className="text-xs text-ivory-400">{c.type.toLowerCase()} · {c.classification.toLowerCase()}</span></div>
            <p className="text-sm text-ivory-400">Review in full at <a className="text-champagne-400 hover:underline" href={`/c/${c.id}`}>the content page</a> (you can view anything in the queue).</p>
            <TextField label="Reason (needed to reject or request changes)" value={reason[c.id] ?? ''} onChange={(e) => setReason({ ...reason, [c.id]: e.target.value })} />
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="metal" loading={act.busy === `a${c.id}`} onClick={() => act.run(`a${c.id}`, () => post(`/admin/moderation/content/${c.id}/decide`, { decision: 'APPROVE' }), q.reload)}>Approve</Button>
              <Button size="sm" variant="secondary" disabled={!reason[c.id]?.trim()} onClick={() => act.run(`c${c.id}`, () => post(`/admin/moderation/content/${c.id}/decide`, { decision: 'REQUEST_CHANGES', reason: reason[c.id] }), q.reload)}>Request changes</Button>
              <Button size="sm" variant="danger" disabled={!reason[c.id]?.trim()} onClick={() => act.run(`r${c.id}`, () => post(`/admin/moderation/content/${c.id}/decide`, { decision: 'REJECT', reason: reason[c.id] }), q.reload)}>Reject</Button></div></Card></li>))}</ul>}</section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Take down published content</h2>
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); act.run('td', () => post(`/admin/moderation/content/${take.id}/takedown`, { reason: take.reason }), () => setTake({ id: '', reason: '' })); }}>
          <TextField label="Content ID" value={take.id} onChange={(e) => setTake({ ...take, id: e.target.value.trim() })} required />
          <TextField label="Reason (shown to the creator)" value={take.reason} onChange={(e) => setTake({ ...take, reason: e.target.value })} required minLength={10} />
          <Button type="submit" variant="danger" loading={act.busy === 'td'}>Take down</Button></form></section>
      {act.stepUp}
    </div>
  );
}

interface CApp { id: string; status: string; submittedAt: string; username: string | null; displayName: string | null }
interface Ver { id: string; kind: string; userId?: string; submittedAt?: string; createdAt?: string }
export function ReviewConsole() {
  const apps = useLoad<CApp[]>('/admin/creator-applications');
  const vers = useLoad<Ver[]>('/admin/verifications');
  const act = useAction();
  const [note, setNote] = useState<Record<string, string>>({});
  const reload = () => { apps.reload(); vers.reload(); };
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <section className="space-y-3"><h2 className="font-display text-2xl">Identity verifications</h2>
        <p className="text-sm text-ivory-400">Reviews are manual. Legal details are visible only to authorised staff and every view is logged.</p>
        {vers.error ? <ErrorNotice error={vers.error} /> : !vers.data?.length ? <Empty>Nothing waiting.</Empty> : <ul className="space-y-3">{vers.data.map((v) => (
          <li key={v.id}><Card className="space-y-3 p-4"><p className="text-sm">{v.kind.toLowerCase().replace(/_/g, ' ')} · {day(v.submittedAt ?? v.createdAt)}</p>
            <TextField label="Reason (needed to reject)" value={note[v.id] ?? ''} onChange={(e) => setNote({ ...note, [v.id]: e.target.value })} />
            <div className="flex gap-2"><Button size="sm" variant="metal" loading={act.busy === `va${v.id}`} onClick={() => act.run(`va${v.id}`, () => post(`/admin/verifications/${v.id}/review`, { decision: 'APPROVED' }), reload)}>Approve</Button>
              <Button size="sm" variant="danger" disabled={!note[v.id]?.trim()} onClick={() => act.run(`vr${v.id}`, () => post(`/admin/verifications/${v.id}/review`, { decision: 'REJECTED', reason: note[v.id] }), reload)}>Reject</Button></div></Card></li>))}</ul>}</section>
      <section className="space-y-3"><h2 className="font-display text-2xl">Creator applications</h2>
        {apps.error ? <ErrorNotice error={apps.error} /> : !apps.data?.length ? <Empty>Nothing waiting.</Empty> : <ul className="space-y-3">{apps.data.map((a) => (
          <li key={a.id}><Card className="space-y-3 p-4"><div className="flex items-center justify-between"><p className="font-medium">{a.displayName ?? 'No profile'} <span className="text-ivory-400">@{a.username}</span></p><StatusBadge status={a.status} /></div>
            <TextField label="Note (needed to reject)" value={note[a.id] ?? ''} onChange={(e) => setNote({ ...note, [a.id]: e.target.value })} />
            <div className="flex gap-2"><Button size="sm" variant="metal" loading={act.busy === `aa${a.id}`} onClick={() => act.run(`aa${a.id}`, () => post(`/admin/creator-applications/${a.id}/review`, { decision: 'APPROVED' }), reload)}>Approve</Button>
              <Button size="sm" variant="danger" disabled={!note[a.id]?.trim()} onClick={() => act.run(`ar${a.id}`, () => post(`/admin/creator-applications/${a.id}/review`, { decision: 'REJECTED', note: note[a.id] }), reload)}>Reject</Button></div></Card></li>))}</ul>}</section>
      {act.stepUp}
    </div>
  );
}

interface Lead { id: string; name: string; email: string; handle: string | null; audienceSize: string | null; note: string | null; source: string | null; status: string; createdAt: string }
const AUD: Record<string, string> = { UNDER_1K: 'under 1k', '1K_10K': '1k–10k', '10K_100K': '10k–100k', OVER_100K: 'over 100k' };
/** Staff import of creators who have already agreed to be listed. One per line: email, then how they agreed. Sends each a claim link; publishes nothing. */
function InviteListed() {
  const [text, setText] = useState('');
  const [ok, setOk] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function send() {
    const rows = text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const i = l.search(/[,\t]/); return i < 0 ? { email: l, consentNote: '' } : { email: l.slice(0, i).trim(), consentNote: l.slice(i + 1).trim() }; });
    setBusy(true); setMsg(null);
    try { const r = await post<{ invited: number; skipped: number }>('/admin/listings/bulk', { rows, consentConfirmed: ok }); setMsg(`Sent ${r.invited} claim link(s). Skipped ${r.skipped} row(s) with no valid email or no note on how they agreed.`); setText(''); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Could not send.'); } finally { setBusy(false); }
  }
  return (
    <Card className="space-y-3 p-4">
      <p className="font-medium">Invite creators who agreed to be listed</p>
      <p className="text-sm text-ivory-400">One per line: email, then a short note of how they agreed (for example "replied by email 10 Dec"). Each person gets a claim link. Nothing is published, and every row without a note is skipped.</p>
      <textarea className={`${field} min-h-32 py-2`} value={text} onChange={(e) => setText(e.target.value)} placeholder="name@example.com, replied by email 10 Dec" />
      <label className="flex items-start gap-2 text-sm text-ivory-300"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1" /> I confirm every person on this list agreed to be listed.</label>
      <Button size="sm" disabled={!ok || !text.trim() || busy} loading={busy} onClick={send}>Send claim links</Button>
      {msg && <p role="status" className="text-sm text-ivory-200">{msg}</p>}
    </Card>
  );
}

interface ImportRow { row: number; email: string; status: 'READY' | 'IMPORTED' | 'SKIPPED'; reason: string | null }
interface ImportResult { dryRun: boolean; invited: number; skipped: number; results: ImportRow[] }

/** Excel serial dates arrive as Date objects (UTC midnight); typed dates may be 2026-12-01 or 01/12/2026 (day first). Anything else is passed on and the server rejects it. */
export function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10);
  return String(v).trim();
}
export function normaliseDate(v: unknown): string {
  const t = cellText(v);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t;
}
/** Turn sheet rows (first row = headers) into import rows. Header names are matched without case or spacing; "#" is the row label. */
export function sheetToRows(sheet: unknown[][]): { rows: Array<Record<string, string | number>>; missing: string[] } {
  const key = (h: unknown) => cellText(h).toLowerCase().replace(/[\s-]+/g, '_');
  const head = (sheet[0] ?? []).map(key);
  const missing = ['email', 'consent_note', 'consent_date'].filter((c) => !head.includes(c));
  const at = (c: string) => head.indexOf(c);
  const rows = sheet.slice(1).map((r, i) => {
    const g = (c: string) => (at(c) < 0 ? '' : cellText(r[at(c)]));
    const label = at('#') >= 0 ? Number(cellText(r[at('#')])) : NaN;
    return { row: Number.isFinite(label) && label > 0 ? label : i + 2, email: g('email'), consentNote: g('consent_note'), consentDate: normaliseDate(at('consent_date') < 0 ? '' : r[at('consent_date')]), displayName: g('display_name'), username: g('username'), bio: g('bio'), tags: g('tags') };
  }).filter((r) => r.email || r.consentNote || r.username || r.displayName);
  return { rows, missing };
}

/** Upload an .xlsx of creators who agreed to be listed: check every row, then import. Creates pre-filled, unclaimed pages only; no login accounts, nothing public. */
function BulkCreatorImport() {
  const [rows, setRows] = useState<Array<Record<string, string | number>>>([]);
  const [fileName, setFileName] = useState('');
  const [check, setCheck] = useState<ImportResult | null>(null);
  const [done, setDone] = useState<ImportResult | null>(null);
  const [ok, setOk] = useState(false);
  const [send, setSend] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onFile(f: File | undefined) {
    setCheck(null); setDone(null); setMsg(null); setRows([]); setOk(false);
    if (!f) return;
    setFileName(f.name);
    if (!/\.xlsx$/i.test(f.name)) { setMsg('Choose an Excel .xlsx file.'); return; }
    if (f.size > 5_000_000) { setMsg('That file is too large (limit 5 MB).'); return; }
    setBusy(true);
    try {
      const { readSheet } = await import('read-excel-file/browser');
      const { rows: parsed, missing } = sheetToRows((await readSheet(f)) as unknown[][]);
      if (missing.length) { setMsg(`The first row must name these columns: ${missing.join(', ')}.`); return; }
      if (!parsed.length) { setMsg('No rows found under the column names.'); return; }
      if (parsed.length > 500) { setMsg('Up to 500 rows per upload. Split the file and upload it in parts.'); return; }
      setRows(parsed);
      setCheck(await post<ImportResult>('/admin/listings/bulk', { rows: parsed, dryRun: true }));
    } catch (e) { setMsg(e instanceof Error ? e.message : 'Could not read that file.'); } finally { setBusy(false); }
  }
  async function run() {
    setBusy(true); setMsg(null);
    try { setDone(await post<ImportResult>('/admin/listings/bulk', { rows, consentConfirmed: ok, sendClaimLinks: send })); setCheck(null); setRows([]); }
    catch (e) { setMsg(e instanceof Error ? e.message : 'Could not import.'); } finally { setBusy(false); }
  }
  const table = (r: ImportResult) => (
    <div className="max-h-72 overflow-auto rounded-md border border-ink-700"><table className="w-full text-left text-sm"><thead className="sticky top-0 bg-ink-900 text-ivory-400"><tr><th className="p-2">#</th><th className="p-2">Email</th><th className="p-2">Result</th></tr></thead>
      <tbody>{r.results.map((x) => (<tr key={`${x.row}${x.email}`} className="border-t border-ink-700"><td className="p-2">{x.row}</td><td className="p-2 break-all">{x.email || '—'}</td><td className="p-2">{x.status === 'SKIPPED' ? <span className="text-ivory-300">Skipped: {x.reason}</span> : x.status === 'READY' ? 'Ready' : 'Imported'}</td></tr>))}</tbody></table></div>
  );
  return (
    <Card className="space-y-3 p-4">
      <p className="font-medium">Import creators from Excel</p>
      <p className="text-sm text-ivory-400">An .xlsx with these columns in the first row: <code>#</code>, <code>email</code>, <code>consent_note</code>, <code>consent_date</code>, <code>display_name</code>, <code>username</code>, <code>bio</code>, <code>tags</code>. Email, consent note and consent date are required on every row; the rest pre-fill a draft page. This does not create logins or publish anything: each person gets a claim link, confirms their email, registers, and passes the adult/ID check before their page can go live. Tags can be separated by commas.</p>
      <input type="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Excel file of creators" onChange={(e) => onFile(e.target.files?.[0])} className="block w-full text-sm text-ivory-300" />
      {busy && !check && !done && <p className="text-sm text-ivory-400">Checking {fileName}…</p>}
      {check && (<>
        <p role="status" className="text-sm text-ivory-200">{check.invited} of {check.results.length} row(s) are ready. {check.skipped ? `${check.skipped} will be skipped; fix them in the file and upload again if you want them included.` : 'Nothing will be skipped.'}</p>
        {table(check)}
        <label className="flex items-start gap-2 text-sm text-ivory-300"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} className="mt-1" /> I confirm every person on this list agreed to be listed, and the consent note and date on each row are accurate.</label>
        <label className="flex items-start gap-2 text-sm text-ivory-300"><input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} className="mt-1" /> Email each person their claim link now (untick to stage the pages and send links later).</label>
        <Button size="sm" disabled={!ok || !check.invited || busy} loading={busy} onClick={run}>Import {check.invited} creator{check.invited === 1 ? '' : 's'}</Button>
      </>)}
      {done && (<><p role="status" className="text-sm text-ivory-200">Imported {done.invited} creator(s){send ? ' and sent their claim links' : ''}. Skipped {done.skipped}.</p>{table(done)}</>)}
      {msg && <p role="status" className="text-sm text-ivory-200">{msg}</p>}
    </Card>
  );
}

interface Listed { id: string; email: string; source: string; status: string; consentNote: string | null; consentDate: string | null; stagedUsername: string | null; stagedDisplayName: string | null }
/** Pages staff listed that are on the public "waiting to be claimed" list. Removing one takes it down for good. */
function ListedPages() {
  const list = useLoad<Listed[]>('/admin/listings');
  const act = useAction();
  const [why, setWhy] = useState<Record<string, string>>({});
  const rows = (list.data ?? []).filter((l) => l.status === 'LISTED' && l.stagedUsername);
  if (!rows.length) return null;
  return (
    <Card className="space-y-3 p-4">
      <p className="font-medium">Public pages waiting to be claimed ({rows.length})</p>
      <p className="text-sm text-ivory-400">Shown on the creators directory. Remove one if its owner asks or it was listed in error; a removed page can never be claimed or re-imported.</p>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <ul className="space-y-2">{rows.map((l) => (
        <li key={l.id} className="flex flex-wrap items-end gap-2 border-t border-ink-700 pt-2 text-sm">
          <span className="min-w-40 flex-1"><span className="block text-ivory-100">{l.stagedDisplayName} <span className="text-ivory-400">@{l.stagedUsername}</span></span><span className="block break-all text-ivory-400">{l.email} · {l.consentDate ?? ''} · {l.consentNote}</span></span>
          <input className={`${field} max-w-48`} aria-label={`Reason for removing ${l.stagedUsername}`} placeholder="Reason" value={why[l.id] ?? ''} onChange={(e) => setWhy({ ...why, [l.id]: e.target.value })} />
          <Button size="sm" variant="danger" disabled={(why[l.id] ?? '').trim().length < 3} loading={act.busy === l.id} onClick={() => act.run(l.id, () => post(`/admin/listings/${l.id}/remove`, { reason: why[l.id] }), () => list.reload())}>Remove</Button>
        </li>))}</ul>
    </Card>
  );
}

export function LeadsConsole() {
  const leads = useLoad<Lead[]>('/admin/leads');
  const act = useAction();
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <BulkCreatorImport />
      <ListedPages />
      <InviteListed />
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      <p className="text-sm text-ivory-400">People who left their details on the creators page. Contact them from circle@zeitgeist.ng, then mark where they are.</p>
      {leads.error ? <ErrorNotice error={leads.error} /> : !leads.data ? <Loading /> : !leads.data.length ? <Empty>No leads yet.</Empty> : (
        <ul className="space-y-3">{leads.data.map((l) => (
          <li key={l.id}><Card className="space-y-2 p-4">
            <div className="flex items-center justify-between gap-3"><p className="font-medium">{l.name}</p><StatusBadge status={l.status} /></div>
            <p className="text-sm text-ivory-300"><a className="text-champagne-400 underline" href={`mailto:${l.email}`}>{l.email}</a>{l.handle ? ` · ${l.handle}` : ''}{l.audienceSize ? ` · audience ${AUD[l.audienceSize] ?? l.audienceSize}` : ''} · {day(l.createdAt)}</p>
            <div className="flex flex-wrap gap-2">{(['CONTACTED', 'JOINED', 'NOT_A_FIT'] as const).map((s) => (
              <Button key={s} size="sm" variant="secondary" disabled={l.status === s} loading={act.busy === `${l.id}${s}`} onClick={() => act.run(`${l.id}${s}`, () => post(`/admin/leads/${l.id}/status`, { status: s }), () => leads.reload())}>{s.replace(/_/g, ' ').toLowerCase()}</Button>))}</div>
          </Card></li>))}</ul>)}
      {act.stepUp}
    </div>
  );
}
