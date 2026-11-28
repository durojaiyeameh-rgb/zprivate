import { cn } from '@/lib/cn';

/** Pseudonymous avatar placeholder — initials on a deterministic tone. No external images. */
export function Avatar({ name, size = 40, className }: { name: string; size?: number; className?: string }) {
  const initials = name.trim().split(/\s+/).slice(0, 2).map((p) => p[0]?.toUpperCase() ?? '').join('') || '?';
  return (
    <span
      role="img"
      aria-label={name}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      className={cn('inline-flex shrink-0 select-none items-center justify-center rounded-full border border-champagne-600/50 bg-burgundy-800 font-display text-champagne-300', className)}
    >
      {initials}
    </span>
  );
}
