import type { Metadata } from 'next';
import { AuthShell } from '@/components/auth/AuthShell';
import { ForgotForm } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Reset your password' };
export default function Page() {
  return <AuthShell title="Reset your password" intro="Enter your email and we will send you a reset link."><ForgotForm /></AuthShell>;
}
