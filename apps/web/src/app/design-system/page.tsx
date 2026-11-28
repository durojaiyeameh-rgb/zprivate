import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DesignSystemGallery } from './gallery';

export const metadata: Metadata = { title: 'Design system', robots: { index: false, follow: false } };

export default function Page() {
  // Internal reference page: hidden in production unless explicitly enabled.
  if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_ENABLE_DESIGN_SYSTEM !== 'true') notFound();
  return <DesignSystemGallery />;
}
