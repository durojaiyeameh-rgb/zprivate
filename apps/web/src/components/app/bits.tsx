'use client';
import { Check, Copy } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Badge, Notice, Skeleton } from '@/components/ui';
import { errMsg } from '@/lib/use-api';

export const naira = (kobo: number) => new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN', minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(kobo / 100);
export const day = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

const TONES: Record<string, 'success' | 'warning' | 'danger' | 'neutral' | 'metal'> = {
  ACTIVE: 'success', SUCCEEDED: 'success', PAID: 'success', PUBLISHED: 'success', APPROVED: 'success', GRANTED: 'success', COMPLETED: 'success',
  PENDING: 'warning', INITIATED: 'warning', INCOMPLETE: 'warning', REQUESTED: 'warning', PENDING_MODERATION: 'warning', CHANGES_REQUESTED: 'warning', PARTIALLY_REFUNDED: 'warning',
  FAILED: 'danger', REJECTED: 'danger', TAKEN_DOWN: 'danger', CANCELLED: 'neutral', EXPIRED: 'neutral', DRAFT: 'neutral', REFUNDED: 'neutral', ARCHIVED: 'neutral',
};
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={TONES[status] ?? 'neutral'}>{status.replace(/_/g, ' ').toLowerCase()}</Badge>;

export function Loading() { return <div className="space-y-3" aria-busy="true"><Skeleton className="h-6 w-1/3" /><Skeleton className="h-24 w-full" /></div>; }
export const ErrorNotice = ({ error }: { error: unknown }) => <Notice tone="danger" title="Couldn’t load this">{errMsg(error)}</Notice>;
export const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-md border border-dashed border-ink-600 p-6 text-center text-sm text-ivory-400">{children}</p>;

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" aria-label={`Copy ${label}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-ink-600 px-2.5 text-xs text-ivory-200 hover:border-ivory-400"
      onClick={async () => { try { await navigator.clipboard.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500); } catch { /* clipboard unavailable: the value is visible to copy by hand */ } }}>
      {done ? <Check className="h-4 w-4" aria-hidden /> : <Copy className="h-4 w-4" aria-hidden />}{done ? 'Copied' : 'Copy'}
    </button>
  );
}

export interface Instructions { paymentId: string; reference: string; amountKobo: number; status: string; bank: { bankName: string; accountName: string; accountNumber: string }; note: string }

export function PaymentInstructions({ i, onSent, sending }: { i: Instructions; onSent: () => void; sending: boolean }) {
  const rows: Array<[string, string]> = [['Amount', naira(i.amountKobo)], ['Bank', i.bank.bankName], ['Account name', i.bank.accountName], ['Account number', i.bank.accountNumber], ['Narration / reference', i.reference]];
  return (
    <section aria-label="Bank transfer instructions" className="space-y-4 rounded-lg border border-champagne-500/40 bg-ink-900 p-5">
      <h3 className="font-display text-xl">Pay by bank transfer</h3>
      <dl className="grid gap-3 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-700 pb-2"><dt className="text-ivory-400">{k}</dt><dd className="flex items-center gap-3 font-medium text-ivory-50">{v}<CopyButton text={k === 'Amount' ? String(i.amountKobo / 100) : v} label={k} /></dd></div>
        ))}
      </dl>
      <p className="text-sm text-ivory-300">{i.note}</p>
      {i.status === 'INITIATED'
        ? <button type="button" disabled={sending} onClick={onSent} className="min-h-11 rounded-md bg-champagne-400 px-5 text-sm font-medium text-ink-950 hover:bg-champagne-300 disabled:opacity-60">{sending ? 'Saving…' : 'I’ve made the transfer'}</button>
        : <StatusBadge status="PENDING" />}
    </section>
  );
}
