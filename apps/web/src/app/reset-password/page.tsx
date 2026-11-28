import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AuthShell } from '@/components/auth/AuthShell';
import { ResetForm } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Choose a new password' };
export default function Page() {
  return <AuthShell title="Choose a new password"><Suspense><ResetForm /></Suspense></AuthShell>;
}
