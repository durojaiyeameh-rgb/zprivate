import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { Unsubscribe } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Unsubscribe', robots: { index: false } };
export default function Page() {
  return <AuthShell title="Unsubscribe"><Suspense><Unsubscribe /></Suspense></AuthShell>;
}
