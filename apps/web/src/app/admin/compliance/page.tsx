import type { Metadata } from 'next';
import { ComplianceCentre } from '@/components/app/compliance';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Legal & compliance', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="compliance" title="Legal & compliance"><ComplianceCentre /></Gate>; }
