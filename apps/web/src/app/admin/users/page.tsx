import type { Metadata } from 'next';
import { UsersConsole } from '@/components/app/admin-ops';
import { Gate } from '@/components/app/Gate';

export const metadata: Metadata = { title: 'Users', robots: { index: false } };
export default function Page() { return <Gate audience="admin" activeKey="users" title="Users"><UsersConsole /></Gate>; }
