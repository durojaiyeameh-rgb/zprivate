'use client';
import { usePathname } from 'next/navigation';

/** A Home link on every page except the homepage itself. */
export function HomeButton() {
  const path = usePathname();
  if (path === '/' || path === '') return null;
  return (
    <a href="/" aria-label="Home" className="fixed bottom-20 right-4 z-50 inline-flex min-h-11 items-center gap-2 rounded-full border border-ink-500 bg-ink-900/95 px-4 text-sm font-medium text-ivory-100 shadow-lg backdrop-blur hover:border-champagne-400 md:bottom-4">
      <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11.5 12 4l9 7.5" /><path d="M5 10v10h14V10" /></svg>
      Home
    </a>
  );
}
