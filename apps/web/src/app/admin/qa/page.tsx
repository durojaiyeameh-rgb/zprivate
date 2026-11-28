import type { Metadata } from 'next';
import { QaConsole } from '@/components/app/qa-admin';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Synthetic QA accounts', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="qa" title="Synthetic QA accounts"><QaConsole /></Gate>; }
