import type { Metadata } from 'next';
import { SettingsConsole } from '@/components/app/admin-ops';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Settings', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="settings" title="Settings"><SettingsConsole /></Gate>; }
