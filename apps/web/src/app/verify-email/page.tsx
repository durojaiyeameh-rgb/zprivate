import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { VerifyEmail } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Verify your email' };
export default function Page() {
  return <AuthShell title="Verify your email"><Suspense><VerifyEmail /></Suspense></AuthShell>;
}
