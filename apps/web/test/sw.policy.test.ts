import { createRequire } from 'module';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const sw = require('../public/sw.js') as {
  isCacheableAsset: (u: URL, m: string, o: string) => boolean;
  isStorableResponse: (s: number, t: string, cc: string | null) => boolean;
  safeNotificationPath: (p: unknown) => string;
};
const O = 'https://app.example';
const u = (p: string) => new URL(p, O);

describe('service worker cache policy (allow-list)', () => {
  it('caches only public static assets', () => {
    expect(sw.isCacheableAsset(u('/_next/static/chunks/main-abc.js'), 'GET', O)).toBe(true);
    expect(sw.isCacheableAsset(u('/icons/icon-192.png'), 'GET', O)).toBe(true);
    expect(sw.isCacheableAsset(u('/fonts/x.woff2'), 'GET', O)).toBe(true);
  });

  it('never caches API, media, admin/studio, inbox or arbitrary pages', () => {
    for (const p of ['/api/v1/me', '/media/abc.jpg', '/admin/users', '/studio/earnings', '/inbox', '/profile', '/discover', '/memberships', '/']) {
      expect(sw.isCacheableAsset(u(p), 'GET', O), p).toBe(false);
    }
  });

  it('never caches non-GET, cross-origin or parameterised (signed) URLs', () => {
    expect(sw.isCacheableAsset(u('/icons/icon-192.png'), 'POST', O)).toBe(false);
    expect(sw.isCacheableAsset(new URL('https://bucket.s3.example/x.jpg?X-Amz-Signature=1'), 'GET', O)).toBe(false);
    expect(sw.isCacheableAsset(new URL('https://api.example/icons/a.png'), 'GET', O)).toBe(false);
    expect(sw.isCacheableAsset(u('/icons/a.png?token=abc'), 'GET', O)).toBe(false);
  });

  it('refuses to store no-store/private, non-200 and opaque responses', () => {
    expect(sw.isStorableResponse(200, 'basic', 'public, max-age=31536000, immutable')).toBe(true);
    expect(sw.isStorableResponse(200, 'basic', 'no-store')).toBe(false);
    expect(sw.isStorableResponse(200, 'basic', 'private, max-age=60')).toBe(false);
    expect(sw.isStorableResponse(404, 'basic', null)).toBe(false);
    expect(sw.isStorableResponse(200, 'opaque', null)).toBe(false);
    expect(sw.isStorableResponse(200, 'cors', null)).toBe(false);
  });

  it('restricts notification click targets to same-origin paths', () => {
    expect(sw.safeNotificationPath('/memberships')).toBe('/memberships');
    expect(sw.safeNotificationPath('https://evil.example')).toBe('/');
    expect(sw.safeNotificationPath('//evil.example')).toBe('/');
    expect(sw.safeNotificationPath('/\\evil')).toBe('/');
    expect(sw.safeNotificationPath(undefined)).toBe('/');
  });
});
