"use client";
import { usePathname } from 'next/navigation';
import { ContentView, CreatorPage } from '@/components/app/discover';

/** Static export serves one placeholder page for every id/username; the real value is the last URL segment. */
function lastSegment(pathname: string | null): string {
  const parts = (pathname ?? '').split('/').filter(Boolean);
  return decodeURIComponent(parts[parts.length - 1] ?? '');
}
export function ContentViewFromUrl() { return <ContentView id={lastSegment(usePathname())} />; }
export function CreatorPageFromUrl() { return <CreatorPage username={lastSegment(usePathname())} />; }
