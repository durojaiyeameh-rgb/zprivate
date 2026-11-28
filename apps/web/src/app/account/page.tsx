import type { Metadata } from 'next';
import { AccountPage } from '@/components/app/account';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Your account', robots: { index: false } };
export default function Page() { return <Gate audience="subscriber" activeKey="profile" title="Your account"><AccountPage /></Gate>; }
