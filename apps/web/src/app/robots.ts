import type { MetadataRoute } from 'next';
export const dynamic = 'force-static';

// Public marketing pages are open to search engines; signed-in and admin areas stay out.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: ['/$', '/creators/', '/samples/', '/legal/', '/register/', '/login/'], disallow: ['/admin/', '/studio/', '/account/', '/billing/', '/inbox/', '/api/', '/c/', '/u/'] },
    sitemap: 'https://private.zeitgeist.ng/sitemap.xml',
  };
}
