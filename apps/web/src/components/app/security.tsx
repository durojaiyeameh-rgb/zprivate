'use client';
import { Card, Notice } from '@/components/ui';
import { useLoad } from '@/lib/use-api';
import { Empty, ErrorNotice, Loading } from './bits';

interface Dash {
  scanner: { installed: boolean; engine: string; available: boolean; version: string; signatureDate: string | null; signatureAgeHours: number | null; stale: boolean; error: string | null; maxSignatureAgeHours: number };
  counts: { scanned: number; infected: number; quarantined: number; awaitingScan: number; failedScans: number; stuckAfterRetries: number; last24h: number };
  lastSuccessfulScanAt: string | null; publishPolicy: string;
  recentEvents: { at: string; engine: string; result: string; signature: string | null; detail: string | null }[];
}

export function MalwareSecurity() {
  const q = useLoad<Dash>('/admin/security/malware');
  if (q.loading) return <Loading />;
  if (q.error) return <ErrorNotice error={q.error} />;
  const d = q.data!; const s = d.scanner;
  const healthy = s.available && !s.stale;
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      {healthy
        ? <Notice tone="success" title="Scanner operational">{s.engine} is answering and its signatures are current. New uploads are scanned before release.</Notice>
        : <Notice tone="danger" title={s.installed ? 'Scanner not usable: uploads are held' : 'No malware scanner installed: uploads are held'}>{s.error ?? 'ClamAV was not found on this server.'} Nothing is published until a scan returns clean. This is the intended fail-closed behaviour.</Notice>}
      <dl className="grid gap-4 sm:grid-cols-3">
        {([['Engine', s.installed ? s.engine : 'not installed'], ['Version', s.version || '—'], ['Signatures updated', s.signatureDate ? `${s.signatureDate.slice(0, 16).replace('T', ' ')} UTC (${s.signatureAgeHours} h ago)` : '—'],
          ['Last successful scan', d.lastSuccessfulScanAt ? d.lastSuccessfulScanAt.slice(0, 16).replace('T', ' ') : 'none yet'], ['Files scanned', String(d.counts.scanned)], ['Infected files', String(d.counts.infected)],
          ['Quarantined', String(d.counts.quarantined)], ['Awaiting scan', String(d.counts.awaitingScan)], ['Scan errors', String(d.counts.failedScans)]] as [string, string][])
          .map(([k, v]) => <Card key={k} className="p-4"><dt className="text-xs uppercase tracking-wide text-ivory-400">{k}</dt><dd className="mt-1 break-words text-lg text-ivory-50">{v}</dd></Card>)}
      </dl>
      {d.counts.stuckAfterRetries > 0 && <Notice tone="warning" title="Files stuck after repeated scan failures">{d.counts.stuckAfterRetries} file(s) failed 5 scan attempts and remain unpublished. Check the scanner, then ask the creators to re-upload.</Notice>}
      <section aria-labelledby="ev"><h2 id="ev" className="font-display text-2xl">Recent security events</h2>
        {d.recentEvents.length ? <table className="mt-3 w-full text-left text-sm"><thead className="text-ivory-400"><tr><th className="py-1 font-normal">When (UTC)</th><th className="font-normal">Engine</th><th className="font-normal">Result</th><th className="font-normal">Detail</th></tr></thead>
          <tbody>{d.recentEvents.map((e, i) => <tr key={i} className="border-t border-ink-700"><td className="py-2">{e.at.slice(0, 19).replace('T', ' ')}</td><td>{e.engine}</td><td className={e.result === 'CLEAN' ? '' : 'text-champagne-400'}>{e.result}</td><td>{e.signature ?? e.detail ?? ''}</td></tr>)}</tbody></table> : <Empty>No scans yet.</Empty>}
      </section>
      <p className="text-sm text-ivory-400">{d.publishPolicy}</p>
    </div>
  );
}
