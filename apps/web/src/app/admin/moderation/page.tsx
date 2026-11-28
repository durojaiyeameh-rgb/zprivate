import type { Metadata } from 'next';
import { ModerationConsole } from '@/components/app/admin';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Moderation', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="moderation" title="Moderation"><ModerationConsole /></Gate>; }
