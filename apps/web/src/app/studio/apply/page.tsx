import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { CreatorApply } from '@/components/app/studio';

export const metadata: Metadata = { title: 'Become a creator', robots: { index: false } };
export default function Page() { return <Gate audience="subscriber" activeKey="profile" title="Become a creator"><CreatorApply /></Gate>; }
