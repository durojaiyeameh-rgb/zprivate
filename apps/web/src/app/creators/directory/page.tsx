import type { Metadata } from 'next';
import { CreatorDirectory } from '@/components/CreatorDirectory';

export const metadata: Metadata = {
  title: 'Creator directory',
  description: 'Verified adult creators on ZEITGEIST PRIVATE who chose to be listed. 18+ only.',
  alternates: { canonical: '/creators/directory/' },
  robots: { index: true, follow: true },
};
export default function Page() {
  return <main id="main" className="container-page py-12"><CreatorDirectory /></main>;
}
