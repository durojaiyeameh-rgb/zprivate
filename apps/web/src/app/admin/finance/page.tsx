import type { Metadata } from 'next';
import { FinanceConsole } from '@/components/app/admin';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Finance', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="finance" title="Finance"><FinanceConsole /></Gate>; }
