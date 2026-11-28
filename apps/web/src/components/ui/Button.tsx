'use client';
import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';
import { Spinner } from './Spinner';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'metal';
type Size = 'sm' | 'md' | 'lg';

const variants: Record<Variant, string> = {
  primary: 'bg-burgundy-700 text-ivory-50 hover:bg-burgundy-600 active:bg-burgundy-800',
  secondary: 'border border-ink-600 bg-ink-800 text-ivory-100 hover:border-ivory-400 hover:bg-ink-700',
  ghost: 'text-ivory-200 hover:bg-ink-800 hover:text-ivory-50',
  danger: 'border border-signal-danger/60 text-signal-danger hover:bg-signal-danger/10',
  metal: 'bg-champagne-400 text-ink-950 hover:bg-champagne-300',
};
const sizes: Record<Size, string> = {
  sm: 'min-h-9 px-3 text-sm',
  md: 'min-h-11 px-5 text-sm', // 44px minimum touch target
  lg: 'min-h-12 px-7 text-base',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
  /** Shows a spinner, sets aria-busy, and blocks repeat submissions. */
  loading?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', loading = false, disabled, className, children, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex items-center justify-center gap-2 rounded-md font-medium tracking-wide transition-colors duration-200 ease-luxe',
        'focus-visible:outline-none focus-visible:shadow-ring disabled:cursor-not-allowed disabled:opacity-50',
        variants[variant],
        sizes[size],
        className,
      )}
      {...rest}
    >
      {loading && <Spinner className="h-4 w-4" />}
      <span>{children}</span>
    </button>
  );
});
