'use client';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './Button';

/**
 * Modal built on the native <dialog>: focus is trapped and returned by the browser, Esc closes,
 * background is inert. We only add a labelled title and a scrim click-to-close.
 */
export function Dialog({ open, onClose, title, children, footer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      aria-labelledby="dlg-title"
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      className="w-[min(32rem,calc(100vw-2rem))] rounded-lg border border-ink-600 bg-ink-850 p-0 text-ivory-100 shadow-card backdrop:bg-ink-950/80 backdrop:backdrop-blur-sm"
    >
      <div className="space-y-4 p-6">
        <h2 id="dlg-title" className="font-display text-xl">{title}</h2>
        <div className="text-sm text-ivory-300">{children}</div>
        <div className="flex justify-end gap-2 pt-2">
          {footer ?? <Button variant="secondary" onClick={onClose}>Close</Button>}
        </div>
      </div>
    </dialog>
  );
}
