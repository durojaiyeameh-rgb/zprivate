import type { Metadata } from 'next';
import { FeedAdminConsole } from '@/components/app/feed';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Content engine', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="feed" title="Content engine"><FeedAdminConsole /></Gate>; }
