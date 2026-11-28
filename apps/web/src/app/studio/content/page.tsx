import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { ContentManager } from '@/components/app/studio';

export const metadata: Metadata = { title: 'Content', robots: { index: false } };
export default function Page() { return <Gate audience="creator" activeKey="content" title="Content"><ContentManager /></Gate>; }
