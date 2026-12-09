import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { HomeButton } from '@/components/shell/HomeButton';
import { OnlineBanner } from '@/components/pwa/OnlineBanner';
import { ServiceWorkerRegister } from '@/components/pwa/ServiceWorkerRegister';
import './globals.css';

const allowIndexing = process.env.NEXT_PUBLIC_ALLOW_INDEXING !== 'false';

export const metadata: Metadata = {
  metadataBase: new URL('https://private.zeitgeist.ng'),
  title: { default: 'ZEITGEIST PRIVATE', template: '%s · ZEITGEIST PRIVATE' },
  description: 'Your world. Your audience. Your terms. A premium creator membership platform for verified adults.',
  applicationName: 'ZEITGEIST PRIVATE',
  manifest: '/manifest.webmanifest',
  // Default is noindex. Only the homepage, creators page and legal pages opt in (see each page's metadata); app screens never do.
  robots: allowIndexing ? { index: true, follow: true } : { index: false, follow: false },
  icons: { icon: [{ url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' }], apple: '/icons/apple-touch-icon.png' },
  appleWebApp: { capable: true, title: 'ZEITGEIST', statusBarStyle: 'black-translucent' },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = {
  themeColor: '#0B0A0B',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG" suppressHydrationWarning>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-ink-800 focus:px-4 focus:py-2">
          Skip to content
        </a>
        <OnlineBanner />
        {children}
        <HomeButton />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
