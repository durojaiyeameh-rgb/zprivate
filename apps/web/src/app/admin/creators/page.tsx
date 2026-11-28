import type { Metadata } from 'next';
import { ReviewConsole } from '@/components/app/admin';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Reviews', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="creators" title="Reviews"><ReviewConsole /></Gate>; }
