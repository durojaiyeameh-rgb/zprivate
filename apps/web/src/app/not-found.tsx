import Link from 'next/link';

export default function NotFound() {
  return (
    <main id="main" className="container-page flex min-h-dvh flex-col items-start justify-center gap-4 py-20">
      <p className="eyebrow">404</p>
      <h1 className="font-display text-4xl">That page doesn’t exist.</h1>
      <Link href="/" className="text-champagne-400 underline">Return home</Link>
    </main>
  );
}
