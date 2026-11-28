import type { Metadata } from 'next';
import { ContentViewFromUrl } from '@/components/app/from-url';
import { AppShell } from '@/components/shell/AppShell';

export const metadata: Metadata = { title: 'Content', robots: { index: false } };
// Static export: one placeholder page is built; .htaccess serves it for every id and the client reads the real value from the URL.
export const dynamicParams = false;
export function generateStaticParams() { return [{ id: '_' }]; }
export default function Page() {
  return <AppShell audience="subscriber" activeKey="discover" title="Content"><ContentViewFromUrl /></AppShell>;
}
