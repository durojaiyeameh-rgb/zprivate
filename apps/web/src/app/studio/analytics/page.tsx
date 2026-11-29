import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { AnalyticsPanel } from '@/components/app/growth';

export const metadata: Metadata = { title: 'Analytics', robots: { index: false } };
export default function Page() { return <Gate audience="creator" activeKey="analytics" title="Analytics"><AnalyticsPanel /></Gate>; }
