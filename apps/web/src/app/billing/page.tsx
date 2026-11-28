import type { Metadata } from 'next';
import { BillingPanel } from '@/components/app/billing';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Billing', robots: { index: false } };
export default function Page() { return <Gate audience="subscriber" activeKey="memberships" title="Billing"><BillingPanel /></Gate>; }
