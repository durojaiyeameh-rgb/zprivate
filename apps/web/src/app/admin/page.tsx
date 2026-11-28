import type { Metadata } from 'next';
import { OverviewConsole } from '@/components/app/admin-ops';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Overview', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="overview" title="Overview"><OverviewConsole /></Gate>; }
