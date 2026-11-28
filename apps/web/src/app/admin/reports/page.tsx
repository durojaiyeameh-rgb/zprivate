import type { Metadata } from 'next';
import { ReportsConsole } from '@/components/app/safety';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Reports and appeals', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="reports" title="Reports and appeals"><ReportsConsole /></Gate>; }
