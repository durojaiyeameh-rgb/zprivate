import type { Metadata } from 'next';
import { LeadsConsole } from '@/components/app/admin';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Creator leads', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="leads" title="Creator leads"><LeadsConsole /></Gate>; }
