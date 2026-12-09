import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { ClaimPage } from '@/components/auth/claim';

export const metadata: Metadata = { title: 'Claim your page', robots: { index: false } };
export default function Page() {
  return <AuthShell title="Claim your page"><Suspense><ClaimPage /></Suspense></AuthShell>;
}
