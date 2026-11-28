import type { Metadata } from 'next';
import Link from 'next/link';
import { AuthShell } from '@/components/auth/AuthShell';
import { RegisterForm } from '@/components/auth/forms';

export const metadata: Metadata = { title: 'Create an account' };
export default function Page() {
  return <AuthShell title="Create an account" intro="For adults aged 18 and over." footer={<>Already have an account? <Link href="/login" className="text-champagne-400 hover:underline">Sign in</Link></>}><RegisterForm /></AuthShell>;
}
