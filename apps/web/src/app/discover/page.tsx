import type { Metadata } from 'next';
import { DiscoverFeed } from '@/components/app/discover';
import { AppShell } from '@/components/shell/AppShell';

export const metadata: Metadata = { title: 'Discover' };
export default function Page() { return <AppShell audience="subscriber" activeKey="discover" title="Discover"><DiscoverFeed /></AppShell>; }
