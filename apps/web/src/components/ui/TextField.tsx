'use client';
import { forwardRef, useId, type InputHTMLAttributes } from 'react';
import { cn } from '@/lib/cn';

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
}

/** Label, hint and error are programmatically associated (aria-describedby / aria-invalid). */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField({ label, hint, error, id, className, required, ...rest }, ref) {
  const auto = useId();
  const inputId = id ?? auto;
  const hintId = hint ? `${inputId}-hint` : undefined;
  const errId = error ? `${inputId}-err` : undefined;
  return (
    <div className="space-y-1.5">
      <label htmlFor={inputId} className="block text-sm font-medium text-ivory-200">
        {label}
        {required && <span className="ml-1 text-champagne-400" aria-hidden>*</span>}
      </label>
      <input
        ref={ref}
        id={inputId}
        required={required}
        aria-invalid={error ? true : undefined}
        aria-describedby={[hintId, errId].filter(Boolean).join(' ') || undefined}
        className={cn(
          'min-h-11 w-full rounded-md border bg-ink-900 px-3.5 text-ivory-100 placeholder:text-ivory-500',
          'transition-colors duration-200 focus-visible:outline-none focus-visible:shadow-ring',
          error ? 'border-signal-danger' : 'border-ink-600 hover:border-ivory-500 focus:border-champagne-400',
          className,
        )}
        {...rest}
      />
      {hint && !error && <p id={hintId} className="text-xs text-ivory-400">{hint}</p>}
      {error && <p id={errId} role="alert" className="text-xs text-signal-danger">{error}</p>}
    </div>
  );
});
