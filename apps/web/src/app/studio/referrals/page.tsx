import type { Metadata } from 'next';
import { Gate } from '@/components/app/Gate';
import { ReferralPanel } from '@/components/app/growth';

export const metadata: Metadata = { title: 'Invite creators', robots: { index: false } };
export default function Page() { return <Gate audience="creator" activeKey="referrals" title="Invite creators"><ReferralPanel /></Gate>; }
