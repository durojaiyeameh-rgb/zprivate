import type { Metadata } from 'next';
import { FeedTimeline } from '@/components/app/feed';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Community', robots: { index: false } };
export default function Page() { return <Gate audience="subscriber" activeKey="feed" title="Community"><FeedTimeline /></Gate>; }
