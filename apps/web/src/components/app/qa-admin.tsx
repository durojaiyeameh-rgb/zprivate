'use client';
import { useState } from 'react';
import { Button, Card, Notice, TextField } from '@/components/ui';
import { API_BASE, api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Loading, StatusBadge } from './bits';

const send = <T,>(method: string, path: string, body?: unknown) => api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const field = 'min-h-11 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 text-ivory-100';
const DELETE_PHRASE = 'DELETE SYNTHETIC';

interface Summary { label: string; total: number; female: number; male: number; byZone: Record<string, number>; byType: Record<string, number>; byCreationStatus: Record<string, number>; byAccountStatus: Record<string, number>; genuineUsers: number; syntheticUsers: number; profilesComplete: number }
interface Acct { samplePath: string; userId: string; qaId: string; label: string; publicNumber: number; gender: string; displayName: string; username: string; permalink: string; zone: string; state: string; city: string; accountType: string; bio: string; accountStatus: string; creationStatus: string; avatarUrl: string | null }
interface Page { total: number; page: number; pageSize: number; items: Acct[] }

const Stat = ({ k, v }: { k: string; v: number | string }) => <div className="rounded-md border border-ink-700 p-3"><p className="text-xs uppercase tracking-wide text-ivory-400">{k}</p><p className="font-display text-2xl">{v}</p></div>;

/** Staff-only console for synthetic QA accounts. Every row is labelled SYNTHETIC QA; the server refuses to touch real users. */
export function QaConsole() {
  const [f, setF] = useState({ q: '', gender: '', zone: '', type: '', status: '', page: 1 });
  const [sel, setSel] = useState<string[]>([]);
  const [confirm, setConfirm] = useState('');
  const qs = new URLSearchParams(Object.entries({ ...f, page: String(f.page), pageSize: '25' }).filter(([, v]) => v !== '')).toString();
  const sum = useLoad<Summary>('/admin/qa/summary');
  const list = useLoad<Page>(`/admin/qa/accounts?${qs}`);
  const act = useAction();
  const reload = () => { sum.reload(); list.reload(); setSel([]); };
  const toggle = (id: string) => setSel(sel.includes(id) ? sel.filter((x) => x !== id) : [...sel, id]);
  const bulk = (action: 'deactivate' | 'reactivate' | 'delete') => act.run(`b${action}`, () => send('POST', '/admin/qa/bulk', { action, ids: sel, ...(action === 'delete' ? { confirm: DELETE_PHRASE } : {}) }), reload);
  const set = (patch: Partial<typeof f>) => setF({ ...f, page: 1, ...patch });
  return (
    <div className="mx-auto max-w-5xl space-y-8">
      <Notice tone="warning" title="SYNTHETIC QA accounts">Fictional test profiles only. They are excluded from genuine user counts and rankings, cannot pay or be paid, and never receive email.</Notice>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      {sum.data && sum.data.total < 105 && <SeedCard onDone={reload} />}
      <section className="space-y-3"><h2 className="font-display text-2xl">Overview</h2>
        {sum.loading ? <Loading /> : sum.error ? <ErrorNotice error={sum.error} /> : sum.data && <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Stat k="Total" v={sum.data.total} /><Stat k="Female" v={sum.data.female} /><Stat k="Male" v={sum.data.male} /><Stat k="Genuine users" v={sum.data.genuineUsers} /></div>
          <p className="text-sm text-ivory-400">By type: {Object.entries(sum.data.byType).map(([k, v]) => `${k.toLowerCase()} ${v}`).join(' · ')} · By zone: {Object.entries(sum.data.byZone).map(([k, v]) => `${k} ${v}`).join(' · ')} · Status: {Object.entries(sum.data.byAccountStatus).map(([k, v]) => `${k.toLowerCase()} ${v}`).join(' · ')}</p></>}
        <a className="inline-block text-sm text-champagne-400 hover:underline" href={`${API_BASE}/api/v1/admin/qa/export.csv`}>Export directory (CSV)</a>
      </section>

      <section className="space-y-3"><h2 className="font-display text-2xl">Accounts</h2>
        <div className="grid gap-3 sm:grid-cols-5">
          <TextField label="Search" value={f.q} onChange={(e) => set({ q: e.target.value })} />
          <label className="text-sm">Gender<select className={field} value={f.gender} onChange={(e) => set({ gender: e.target.value })}><option value="">All</option><option value="FEMALE">Female</option><option value="MALE">Male</option></select></label>
          <label className="text-sm">Type<select className={field} value={f.type} onChange={(e) => set({ type: e.target.value })}><option value="">All</option><option value="CREATOR">Creator</option><option value="SUBSCRIBER">Subscriber</option></select></label>
          <label className="text-sm">Zone<select className={field} value={f.zone} onChange={(e) => set({ zone: e.target.value })}><option value="">All</option>{['North Central', 'North East', 'North West', 'South East', 'South South', 'South West'].map((z) => <option key={z}>{z}</option>)}</select></label>
          <label className="text-sm">Status<select className={field} value={f.status} onChange={(e) => set({ status: e.target.value })}><option value="">All</option><option value="ACTIVE">Active</option><option value="SUSPENDED">Deactivated</option></select></label>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <span className="text-sm text-ivory-400">{sel.length} selected</span>
          <Button size="sm" variant="secondary" disabled={!sel.length} loading={act.busy === 'bdeactivate'} onClick={() => bulk('deactivate')}>Deactivate</Button>
          <Button size="sm" variant="secondary" disabled={!sel.length} loading={act.busy === 'breactivate'} onClick={() => bulk('reactivate')}>Reactivate</Button>
          <TextField label={`Type ${DELETE_PHRASE} to enable delete`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          <Button size="sm" variant="danger" disabled={!sel.length || confirm !== DELETE_PHRASE} loading={act.busy === 'bdelete'} onClick={() => bulk('delete')}>Delete selected</Button>
        </div>
        {list.loading ? <Loading /> : list.error ? <ErrorNotice error={list.error} /> : !list.data?.items.length ? <Empty>No synthetic accounts match.</Empty> : <>
          <ul className="space-y-2">{list.data.items.map((a) => (
            <li key={a.userId}><Card className="flex flex-wrap items-center gap-3 p-3">
              <input type="checkbox" aria-label={`Select ${a.qaId}`} checked={sel.includes(a.userId)} onChange={() => toggle(a.userId)} />
              {a.avatarUrl && /* eslint-disable-next-line @next/next/no-img-element */ <img src={`${API_BASE}${a.avatarUrl}`} alt="" width={48} height={48} className="h-12 w-12 rounded-full object-cover" />}
              <div className="min-w-0 flex-1"><p className="font-medium">{a.displayName} <span className="ml-1 rounded bg-champagne-400/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-champagne-400">Synthetic QA</span></p>
                <p className="truncate text-xs text-ivory-400"><span className="font-mono">{a.qaId}</span> · {a.gender.toLowerCase()} · {a.accountType.toLowerCase()} · {a.city}, {a.state} · <a className="text-champagne-400 hover:underline" href={a.samplePath}>public page {a.samplePath}</a> · #{a.publicNumber}</p></div>
              <StatusBadge status={a.accountStatus === 'SUSPENDED' ? 'SUSPENDED' : a.creationStatus} />
            </Card></li>))}</ul>
          <div className="flex items-center justify-between text-sm text-ivory-400"><span>{list.data.total} accounts · page {list.data.page}</span>
            <span className="flex gap-2"><Button size="sm" variant="secondary" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>Previous</Button><Button size="sm" variant="secondary" disabled={f.page * list.data.pageSize >= list.data.total} onClick={() => setF({ ...f, page: f.page + 1 })}>Next</Button></span></div></>}
      </section>
      {act.stepUp}
    </div>
  );
}

interface SeedResult { ok: boolean; created: number; alreadySeeded: number; conflicts: Array<{ qaId: string; reason?: string }>; credentialsFile: string | null; credentialsFolder: string | null }
/** One-click creation of the 105 QA accounts. Insert-only; stops without writing anything if any record would collide. */
function SeedCard({ onDone }: { onDone: () => void }) {
  const [backup, setBackup] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [res, setRes] = useState<SeedResult | null>(null);
  const act = useAction();
  return (
    <Card className="space-y-3 p-5">
      <h2 className="font-display text-2xl">Create the 105 QA accounts</h2>
      <p className="text-sm text-ivory-400">Adds the fictional accounts to the database. It only adds rows, never changes a real user, and stops without writing anything if any username, email or number already exists. Random passwords are saved to a private file on the server, not shown here.</p>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      {res && <Notice tone={res.ok ? 'success' : 'danger'} title={res.ok ? `Created ${res.created} accounts (${res.alreadySeeded} already existed)` : 'Nothing was created'}>{res.ok ? (res.credentialsFile ? `Credentials file ${res.credentialsFile} is in ${res.credentialsFolder}. Move it to a password manager and delete it from the server.` : 'Nothing new to create.') : `${res.conflicts.length} conflict(s): ${res.conflicts.map((c) => c.qaId).join(', ')}`}</Notice>}
      <label className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1 h-5 w-5" checked={backup} onChange={(e) => setBackup(e.target.checked)} /> I have taken a database backup.</label>
      <TextField label="Type CREATE QA ACCOUNTS to confirm" value={phrase} onChange={(e) => setPhrase(e.target.value)} />
      <Button variant="metal" disabled={!backup || phrase !== 'CREATE QA ACCOUNTS'} loading={act.busy === 'seed'} onClick={() => act.run('seed', () => send<SeedResult>('POST', '/admin/qa/seed', { confirmBackup: true, confirm: phrase }), (r) => { setRes(r); onDone(); })}>Create accounts</Button>
      {act.stepUp}
    </Card>
  );
}
