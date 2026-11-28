'use client';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

/** Defaults mirror php/src/SiteTexts.php, so pages read correctly before (or without) the API. */
export const TEXT_DEFAULTS = {
  sampleStrip: 'Illustrations only. These are not real people or accounts. Real creators appear here once they join and choose to be featured.',
  samplePage: 'Sample profile. Illustration only: this is not a real person or account.',
  featuredNote: 'Everything on Private is for adults aged 18 and over. Creators are identity-verified before they can publish.',
  footerNote: 'For adults aged 18 and over.',
  earningsNote: 'An illustration of the arithmetic only, not a forecast or a promise of earnings. Results depend entirely on your audience and what you publish. Payouts start at ₦100,000.',
} as const;
export type TextKey = keyof typeof TEXT_DEFAULTS;

let cache: Promise<Record<string, string>> | null = null;
const load = () => (cache ??= api<Record<string, string>>('/site/texts').catch(() => ({} as Record<string, string>)));

/** Renders the editable notice: the default first (also in the static HTML), then the saved wording. */
export function SiteText({ k, className }: { k: TextKey; className?: string }) {
  const [text, setText] = useState<string>(TEXT_DEFAULTS[k]);
  useEffect(() => { let live = true; load().then((t) => { if (live && typeof t[k] === 'string') setText(t[k]); }); return () => { live = false; }; }, [k]);
  return text ? <span className={className}>{text}</span> : null;
}
