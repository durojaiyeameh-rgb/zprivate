import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { EarningsPanel } from '@/components/app/studio';

export const metadata: Metadata = { title: 'Earnings', robots: { index: false } };
export default function Page() { return <Gate audience="creator" activeKey="earnings" title="Earnings"><EarningsPanel /></Gate>; }
