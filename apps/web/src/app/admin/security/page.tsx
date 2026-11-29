import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { MalwareSecurity } from '@/components/app/security';

export const metadata: Metadata = { title: 'Malware security', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="security" title="Malware security"><MalwareSecurity /></Gate>; }
