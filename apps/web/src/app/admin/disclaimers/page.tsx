import type { Metadata } from 'next';
import { DisclaimersConsole } from '@/components/app/site-texts-admin';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Disclaimers', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="disclaimers" title="Disclaimers"><DisclaimersConsole /></Gate>; }
