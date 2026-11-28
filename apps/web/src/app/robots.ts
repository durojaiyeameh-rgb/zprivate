import type { MetadataRoute } from 'next';
export const dynamic = 'force-static';

// Only the homepage, creators page and legal pages are open to search engines. Everything else stays out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: ['/$', '/creators/', '/legal/'], disallow: '/' },
    sitemap: 'https://private.zeitgeist.ng/sitemap.xml',
  };
}
