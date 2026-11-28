'use client';
import { useEffect, useState } from 'react';
import { Button, Notice } from '@/components/ui';

/**
 * Registers the service worker (production only). A waiting worker is never activated silently:
 * the user is offered an explicit update. Also exposes a logout hook that clears runtime caches.
 */
export function ServiceWorkerRegister({ nonce: _nonce }: { nonce?: string }) {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    let cancelled = false;

    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then((reg) => {
      if (cancelled) return;
      if (reg.waiting && navigator.serviceWorker.controller) setWaiting(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const w = reg.installing;
        w?.addEventListener('statechange', () => {
          if (w.state === 'installed' && navigator.serviceWorker.controller) setWaiting(w);
        });
      });
    });

    let reloading = false;
    const onChange = () => {
      if (reloading) return;
      reloading = true;
      window.location.reload();
    };
    navigator.serviceWorker.addEventListener('controllerchange', onChange);

    // Call window.dispatchEvent(new Event('zg:logout')) from the logout flow to wipe runtime caches.
    const onLogout = () => navigator.serviceWorker.controller?.postMessage({ type: 'CLEAR_CACHES' });
    window.addEventListener('zg:logout', onLogout);

    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onChange);
      window.removeEventListener('zg:logout', onLogout);
    };
  }, []);

  if (!waiting) return null;
  return (
    <div className="fixed inset-x-4 bottom-24 z-40 mx-auto max-w-md md:bottom-6">
      <Notice
        title="A new version is ready"
        action={<Button size="sm" variant="metal" onClick={() => waiting.postMessage({ type: 'SKIP_WAITING' })}>Update</Button>}
      >
        Update to get the latest improvements.
      </Notice>
    </div>
  );
}
