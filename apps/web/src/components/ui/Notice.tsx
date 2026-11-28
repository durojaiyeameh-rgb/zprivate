import type { ReactNode } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'info' | 'success' | 'warning' | 'danger';
const tones: Record<Tone, string> = {
  info: 'border-ink-600 text-ivory-200',
  success: 'border-signal-success/40 text-signal-success',
  warning: 'border-signal-warning/40 text-signal-warning',
  danger: 'border-signal-danger/40 text-signal-danger',
};

/** Status messaging. Danger/warning use role="alert"; others use role="status" (polite). */
export function Notice({ tone = 'info', title, children, action, className }: { tone?: Tone; title?: string; children?: ReactNode; action?: ReactNode; className?: string }) {
  const urgent = tone === 'danger' || tone === 'warning';
  return (
    <div role={urgent ? 'alert' : 'status'} className={cn('flex flex-wrap items-center justify-between gap-3 rounded-md border bg-ink-900 px-4 py-3 text-sm', tones[tone], className)}>
      <div>
        {title && <p className="font-medium">{title}</p>}
        {children && <div className={cn(title && 'mt-0.5', 'text-ivory-300')}>{children}</div>}
      </div>
      {action}
    </div>
  );
}
