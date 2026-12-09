import type { Metadata } from 'next';
import { ClaimStrip } from '@/components/ClaimStrip';

export const metadata: Metadata = {
  title: 'Join as a creator',
  description: 'Creators aged 18 and over: enter your email, claim your page and be listed in the ZEITGEIST PRIVATE directory once verified.',
  alternates: { canonical: '/join/' },
  robots: { index: false, follow: true },
};
export default function Page() {
  return (
    <main id="main" className="container-page pt-12">
      <p className="eyebrow">Creators · 18+ only</p>
      <h1 className="mt-3 font-display text-4xl">Be one of the first creators in the directory</h1>
      <p className="mt-3 max-w-2xl text-sm text-ivory-300">Takes under a minute. Enter your email, open the link we send you and your page is yours. A person verifies you are an adult before anything goes live, and you choose what is shown.</p>
      <ClaimStrip />
    </main>
  );
}
