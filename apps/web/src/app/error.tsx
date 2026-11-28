'use client';
import { Button } from '@/components/ui';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main id="main" className="container-page flex min-h-dvh flex-col items-start justify-center gap-4 py-20">
      <p className="eyebrow">Something went wrong</p>
      <h1 className="font-display text-4xl">We hit a problem.</h1>
      <p className="max-w-md text-ivory-300">Please try again. If it keeps happening, quote reference {error.digest ?? 'n/a'} to support.</p>
      <Button onClick={reset}>Try again</Button>
    </main>
  );
}
