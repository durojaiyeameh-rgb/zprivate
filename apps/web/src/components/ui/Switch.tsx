'use client';
import { useId } from 'react';
import { cn } from '@/lib/cn';

export function Switch({ checked, onChange, label, description, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; description?: string; disabled?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <label id={`${id}-l`} className="text-sm font-medium text-ivory-100">{label}</label>
        {description && <p id={`${id}-d`} className="mt-0.5 text-xs text-ivory-400">{description}</p>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-l`}
        aria-describedby={description ? `${id}-d` : undefined}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative mt-0.5 inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition-colors duration-200',
          'focus-visible:outline-none focus-visible:shadow-ring disabled:opacity-50',
          checked ? 'border-burgundy-500 bg-burgundy-700' : 'border-ink-600 bg-ink-800',
        )}
      >
        <span className={cn('inline-block h-5 w-5 rounded-full bg-ivory-100 transition-transform duration-200 ease-luxe', checked ? 'translate-x-6' : 'translate-x-1')} />
      </button>
    </div>
  );
}
