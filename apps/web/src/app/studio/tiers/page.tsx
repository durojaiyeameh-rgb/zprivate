import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { TiersManager } from '@/components/app/studio';

export const metadata: Metadata = { title: 'Tiers', robots: { index: false } };
export default function Page() { return <Gate audience="creator" activeKey="content" title="Membership tiers"><TiersManager /></Gate>; }
