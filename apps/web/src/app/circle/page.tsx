import type { Metadata } from 'next';
import { CircleBrowser } from '@/components/app/feed';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Zeitgeist Circle', robots: { index: false } };
export default function Page() { return <Gate audience="subscriber" activeKey="circle" title="Zeitgeist Circle"><CircleBrowser /></Gate>; }
