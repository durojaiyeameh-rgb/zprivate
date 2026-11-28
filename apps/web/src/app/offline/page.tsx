export const dynamic = 'force-static';
export const metadata = { title: 'Offline', robots: { index: false } };

/** Static, script-free fallback served by the service worker when the network is unavailable. */
export default function Offline() {
  return (
    <main id="main" className="container-page flex min-h-dvh flex-col items-start justify-center gap-4 py-20">
      <p className="eyebrow">Offline</p>
      <h1 className="font-display text-4xl">You’re not connected.</h1>
      <p className="max-w-md text-ivory-300">
        ZEITGEIST PRIVATE never stores private media, messages or account details on your device, so there’s nothing to show until you’re back online. Reconnect and reload this page.
      </p>
    </main>
  );
}
