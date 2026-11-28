import type { MetadataRoute } from 'next';
export const dynamic = 'force-static';

export default function robots(): MetadataRoute.Robots {
  const allow = process.env.NEXT_PUBLIC_ALLOW_INDEXING === 'true';
  return allow ? { rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/studio/', '/admin/', '/inbox'] } } : { rules: { userAgent: '*', disallow: '/' } };
}
