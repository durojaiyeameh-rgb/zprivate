import Link from 'next/link';
import type { ReactNode } from 'react';

/** Shared frame for the account pages. Only links to pages that exist. */
export function AuthShell({ title, intro, children, footer }: { title: string; intro?: string; children: ReactNode; footer?: ReactNode }) {
  return (
    <main id="main" className="container-page flex min-h-dvh flex-col justify-center py-12">
      <div className="mx-auto w-full max-w-md">
        <Link href="/" className="inline-block">
          <span className="eyebrow block">Zeitgeist</span>
          <span className="font-display text-xl leading-none text-ivory-50">Private</span>
        </Link>
        <h1 className="mt-8 text-3xl">{title}</h1>
        {intro && <p className="mt-2 text-sm text-ivory-300">{intro}</p>}
        <div className="mt-8 space-y-5">{children}</div>
        {footer && <div className="mt-8 text-sm text-ivory-400">{footer}</div>}
        <p className="mt-6 text-sm text-ivory-400">Private is where members and verified creators connect, message and build community. <Link href="/creators/directory/" className="text-champagne-400 hover:underline">Browse the creator directory →</Link></p>
      </div>
    </main>
  );
}
