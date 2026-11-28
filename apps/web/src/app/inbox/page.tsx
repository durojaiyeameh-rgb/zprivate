import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { InboxPage } from '@/components/app/safety';

export const metadata: Metadata = { title: 'Inbox', robots: { index: false } };
export default function Page() { return <Gate audience="subscriber" activeKey="inbox" title="Inbox"><InboxPage /></Gate>; }
