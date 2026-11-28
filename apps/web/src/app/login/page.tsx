import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { LoginForm } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Sign in' };
export default function Page() {
  return <AuthShell title="Sign in" footer={<>New here? <Link href="/register" className="text-champagne-400 hover:underline">Create an account</Link></>}><LoginForm /></AuthShell>;
}
