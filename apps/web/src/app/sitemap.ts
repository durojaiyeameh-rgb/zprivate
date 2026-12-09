import type { MetadataRoute } from 'next';
import { SAMPLES } from '@/lib/samples';
import { LEGAL_DOCS } from '@/lib/legal-content';
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const base = 'https://private.zeitgeist.ng';
  return [
    { url: `${base}/`, changeFrequency: 'weekly', priority: 1 },
    { url: `${base}/creators/`, changeFrequency: 'monthly', priority: 0.9 },
    { url: `${base}/creators/directory/`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${base}/creators/guide/`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${base}/samples/`, changeFrequency: 'monthly', priority: 0.8 },
    { url: `${base}/register/`, changeFrequency: 'yearly', priority: 0.6 },
    ...SAMPLES.map((x) => ({ url: `${base}/samples/${x.slug}/`, changeFrequency: 'monthly' as const, priority: 0.5 })),
    { url: `${base}/legal/`, changeFrequency: 'yearly', priority: 0.3 },
    ...LEGAL_DOCS.map((d) => ({ url: `${base}/legal/${d.slug}/`, changeFrequency: 'yearly' as const, priority: 0.3 })),
  ];
}
