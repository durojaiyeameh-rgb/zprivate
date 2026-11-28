import type { MetadataRoute } from 'next';
import { LEGAL_DOCS } from '@/lib/legal-content';
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = 'https://private.zeitgeist.ng';
  return [
    { url: `${base}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/creators/`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${base}/register/`, changeFrequency: 'yearly', priority: 0.6 },
    { url: `${base}/legal/`, changeFrequency: 'yearly', priority: 0.3 },
    ...LEGAL_DOCS.map((d) => ({ url: `${base}/legal/${d.slug}/`, changeFrequency: 'yearly' as const, priority: 0.3 })),
  ];
}
