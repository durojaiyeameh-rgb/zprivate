import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/AuthShell';
import { AccountPanel } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Your account' };
export default function Page() {
  return <AuthShell title="Your account"><AccountPanel /></AuthShell>;
}
