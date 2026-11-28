import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

type Tone = 'neutral' | 'accent' | 'metal' | 'success' | 'warning' | 'danger';
const tones: Record<Tone, string> = {
  neutral: 'border-ink-600 text-ivory-300',
  accent: 'border-burgundy-500/60 text-burgundy-300',
  metal: 'border-champagne-500/50 text-champagne-400',
  success: 'border-signal-success/50 text-signal-success',
  warning: 'border-signal-warning/50 text-signal-warning',
  danger: 'border-signal-danger/50 text-signal-danger',
};

export function Badge({ tone = 'neutral', className, ...rest }: HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return <span className={cn('inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide', tones[tone], className)} {...rest} />;
}
