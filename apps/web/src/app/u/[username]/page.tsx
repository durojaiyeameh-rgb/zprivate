import type { Metadata } from 'next';
import { CreatorPageFromUrl } from '@/components/app/from-url';
import { AppShell } from '@/components/shell/AppShell';

export const metadata: Metadata = { title: 'Creator' };
// Static export: one placeholder page is built; .htaccess serves it for every username and the client reads the real value from the URL.
export const dynamicParams = false;
export function generateStaticParams() { return [{ username: '_' }]; }
export default function Page() {
  return <AppShell audience="subscriber" activeKey="discover" title="Creator"><CreatorPageFromUrl /></AppShell>;
}
