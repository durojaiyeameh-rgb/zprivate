'use client';
import { useState } from 'react';
import { Button, Card, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { ErrorNotice, Loading } from './bits';

interface Item { ref: string; title: string; req: string; law: string; prov: string | null; url: string | null; juris: string; eff: string | null; activity: string; risk: string; tech: string; ops: string; doc: string; evidence: string; owner: string; counsel: boolean; blocks: boolean; ver: string; status: string; ownerAssigned: string | null; reviewDate: string | null; evidenceNote: string | null }
interface Doc { slug: string; title: string; status: string; banner: string | null; counselName: string | null; approvedAt: string | null }
interface Overview {
  disclaimer: string; obligations: Item[]; regulators: { name: string; scope: string; url: string }[]; risks: { ref: string; title: string; level: string; owner: string; mitigation: string }[]; questions: { ref: string; title: string; to: string }[];
  vendors: { name: string; role: string; data: string; status: string }[]; documents: Doc[]; readiness: { launchBlockingOpen: number; blockers: { ref: string; title: string }[]; draftDocumentsAwaitingCounsel: number; note: string };
  history: { at: string; subject: string; action: string; note: string | null }[];
}
const TABS = ['Obligations', 'Documents', 'Risks', 'Open questions', 'Regulators', 'Vendors', 'History'] as const;
const sel = 'min-h-10 rounded-md border border-ink-600 bg-ink-900 px-2 text-ivory-100';
const inp = 'min-h-10 w-full rounded-md border border-ink-600 bg-ink-900 px-3 text-ivory-100';
const VER: Record<string, string> = { SECONDARY_CONFIRMED: 'Confirmed from secondary sources; check official text', NOT_VERIFIED: 'Not yet verified', UNRESOLVED: 'Legal position unresolved: counsel' };

function ItemRow({ it, onSaved }: { it: Item; onSaved: () => void }) {
  const act = useAction();
  const [f, setF] = useState({ status: it.status, owner: it.ownerAssigned ?? '', reviewDate: it.reviewDate ?? '', evidenceNote: it.evidenceNote ?? '' });
  return (
    <details className="rounded-md border border-ink-700 p-3">
      <summary className="cursor-pointer text-sm"><strong>{it.ref}</strong> · {it.title} <span className="ml-2 text-xs text-ivory-400">[{it.risk}{it.blocks ? ' · blocks launch' : ''} · {it.status}]</span></summary>
      <dl className="mt-3 space-y-2 text-sm text-ivory-300">
        {([['Requirement', it.req], ['Law / instrument', it.law], ['Provision', it.prov ?? 'Not verified'], ['Jurisdiction', it.juris], ['Effective', it.eff ?? 'Not recorded'], ['Activity affected', it.activity], ['Technical control', it.tech], ['Operational control', it.ops], ['Document', it.doc], ['Evidence needed', it.evidence], ['Responsible', it.owner], ['Counsel review', it.counsel ? 'Required' : 'Not required'], ['Verification', VER[it.ver] ?? it.ver]] as [string, string][]).map(([k, v]) => <div key={k}><dt className="inline text-ivory-400">{k}: </dt><dd className="inline">{v}</dd></div>)}
        {it.url && <div><a href={it.url} target="_blank" rel="noopener noreferrer" className="text-champagne-400 hover:underline">Official / source document</a></div>}
      </dl>
      <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); act.run(it.ref, () => api(`/admin/compliance/items/${it.ref}`, { method: 'PUT', body: JSON.stringify({ ...f, owner: f.owner || undefined, reviewDate: f.reviewDate || undefined, evidenceNote: f.evidenceNote || undefined }) }), onSaved); }}>
        <label className="text-sm">Status<select className={`${sel} mt-1 w-full`} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>{['OPEN', 'IN_PROGRESS', 'EVIDENCED', 'COUNSEL_REVIEWED', 'CLOSED'].map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className="text-sm">Assigned to<input className={`${inp} mt-1`} value={f.owner} onChange={(e) => setF({ ...f, owner: e.target.value })} /></label>
        <label className="text-sm">Next review date<input type="date" className={`${inp} mt-1`} value={f.reviewDate} onChange={(e) => setF({ ...f, reviewDate: e.target.value })} /></label>
        <label className="text-sm sm:col-span-2">Evidence (required to mark evidenced, reviewed or closed)<textarea className={`${inp} mt-1 min-h-20`} value={f.evidenceNote} onChange={(e) => setF({ ...f, evidenceNote: e.target.value })} /></label>
        <div className="sm:col-span-2 flex items-center gap-3"><Button type="submit" variant="secondary" loading={act.busy === it.ref}>Save</Button>{act.error && <span className="text-sm text-signal-danger">{act.error}</span>}</div>
      </form>
    </details>
  );
}

function DocPanel({ d, onSaved }: { d: Doc; onSaved: () => void }) {
  const [open, setOpen] = useState(false); const [counsel, setCounsel] = useState(''); const [note, setNote] = useState('');
  const body = useLoad<{ body: string; banner: string }>(open ? `/admin/compliance/docs/${d.slug}` : null);
  const act = useAction();
  return (
    <li className="rounded-md border border-ink-700 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-sm">{d.title}</span><span className={`text-xs ${d.status === 'COUNSEL_APPROVED' ? 'text-signal-success' : 'text-champagne-400'}`}>{d.status === 'COUNSEL_APPROVED' ? `Counsel approved (${d.counselName})` : 'DRAFT FOR LEGAL REVIEW'}</span></div>
      <Button variant="secondary" className="mt-2" onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Read draft'}</Button>
      {open && (body.loading ? <Loading /> : body.error ? <ErrorNotice error={body.error} /> : <div className="mt-3 space-y-3">
        {body.data!.banner && <Notice tone="warning" title="Draft">{body.data!.banner}</Notice>}
        <pre className="max-h-96 overflow-auto whitespace-pre-wrap rounded bg-ink-900 p-3 text-xs text-ivory-300">{body.data!.body}</pre>
        {d.status !== 'COUNSEL_APPROVED' && <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); act.run(d.slug, () => api(`/admin/compliance/docs/${d.slug}/approve`, { method: 'POST', body: JSON.stringify({ counselName: counsel, evidenceNote: note }) }), onSaved); }}>
          <p className="text-xs text-ivory-400 sm:col-span-2">Record approval only when a qualified lawyer has actually approved this text and you hold written evidence. This does not publish the document or open any feature gate.</p>
          <input className={inp} placeholder="Counsel's name" value={counsel} onChange={(e) => setCounsel(e.target.value)} required />
          <input className={inp} placeholder="Evidence (letter/email, date, location)" value={note} onChange={(e) => setNote(e.target.value)} required minLength={20} />
          <Button type="submit" variant="secondary" loading={act.busy === d.slug}>Record counsel approval</Button>{act.error && <span className="text-sm text-signal-danger">{act.error}</span>}</form>}
      </div>)}
    </li>
  );
}

export function ComplianceCentre() {
  const q = useLoad<Overview>('/admin/compliance'); const [tab, setTab] = useState<(typeof TABS)[number]>('Obligations');
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} />;
  const d = q.data!;
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <Notice tone="warning" title="Research notes, not legal advice">{d.disclaimer} {d.readiness.launchBlockingOpen} launch-blocking item(s) are not yet reviewed by counsel; {d.readiness.draftDocumentsAwaitingCounsel} document(s) are drafts. {d.readiness.note}</Notice>
      <div className="flex flex-wrap gap-2" role="tablist">{TABS.map((t) => <Button key={t} variant={t === tab ? 'primary' : 'secondary'} onClick={() => setTab(t)}>{t}</Button>)}</div>
      {tab === 'Obligations' && <div className="space-y-2">{d.obligations.map((o) => <ItemRow key={o.ref + o.status + (o.reviewDate ?? '')} it={o} onSaved={q.reload} />)}</div>}
      {tab === 'Documents' && <ul className="space-y-2">{d.documents.map((x) => <DocPanel key={x.slug + x.status} d={x} onSaved={q.reload} />)}</ul>}
      {tab === 'Risks' && <ul className="space-y-2">{d.risks.map((r) => <li key={r.ref} className="rounded-md border border-ink-700 p-3 text-sm"><strong>{r.ref}</strong> · {r.title} <span className="text-xs text-champagne-400">[{r.level}]</span><br /><span className="text-ivory-400">Owner: {r.owner}. Mitigation: {r.mitigation}</span></li>)}</ul>}
      {tab === 'Open questions' && <ul className="space-y-2">{d.questions.map((r) => <li key={r.ref} className="rounded-md border border-ink-700 p-3 text-sm"><strong>{r.ref}</strong> · {r.title}<br /><span className="text-ivory-400">For: {r.to}</span></li>)}</ul>}
      {tab === 'Regulators' && <ul className="space-y-2">{d.regulators.map((r) => <li key={r.name} className="rounded-md border border-ink-700 p-3 text-sm"><strong>{r.name}</strong><br /><span className="text-ivory-400">{r.scope}</span>{r.url && <> · <a href={r.url} target="_blank" rel="noopener noreferrer" className="text-champagne-400 hover:underline">site</a></>}</li>)}</ul>}
      {tab === 'Vendors' && <ul className="space-y-2">{d.vendors.map((r) => <li key={r.name} className="rounded-md border border-ink-700 p-3 text-sm"><strong>{r.name}</strong>: {r.role}<br /><span className="text-ivory-400">Data: {r.data}. Status: {r.status}</span></li>)}</ul>}
      {tab === 'History' && (d.history.length ? <ul className="space-y-1 text-sm">{d.history.map((h, i) => <li key={i} className="border-t border-ink-700 py-2">{h.at.slice(0, 16).replace('T', ' ')} · {h.subject} · {h.action}{h.note ? ` · ${h.note}` : ''}</li>)}</ul> : <Card className="p-4 text-sm text-ivory-400">No review history yet.</Card>)}
    </div>
  );
}
