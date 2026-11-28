'use client';
import Link from 'next/link';
import { MoreHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Dialog } from '@/components/ui';
import { cn } from '@/lib/cn';
import { NAV, splitForMobile, type Audience, type NavItem } from './nav-config';

function NavEntry({ item, active, variant, onNavigate }: { item: NavItem; active: boolean; variant: 'rail' | 'tab' | 'sheet'; onNavigate?: () => void }) {
  const Icon = item.icon;
  const base = {
    rail: 'flex min-h-11 w-full items-center gap-3 rounded-md px-3 text-sm',
    tab: 'flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px]',
    sheet: 'flex min-h-12 w-full items-center gap-3 rounded-md px-3 text-sm',
  }[variant];
  const tone = active ? 'text-champagne-300' : 'text-ivory-300';

  if (!item.available) {
    return (
      <button type="button" aria-disabled="true" title={`${item.label} arrives in build stage ${item.stage}`} onClick={(e) => e.preventDefault()} className={cn(base, 'cursor-not-allowed text-ivory-500')}>
        <Icon className="h-5 w-5" aria-hidden />
        <span>{item.label}</span>
        <span className="sr-only"> — not yet available</span>
      </button>
    );
  }
  return (
    <Link href={item.href} aria-current={active ? 'page' : undefined} onClick={onNavigate} className={cn(base, tone, 'transition-colors hover:text-ivory-50', active && variant === 'rail' && 'bg-ink-800')}>
      <Icon className="h-5 w-5" aria-hidden />
      <span>{item.label}</span>
    </Link>
  );
}

/**
 * Responsive navigation: bottom tab bar on mobile (overflow into "More"), side rail from md up.
 * Destinations that do not exist yet are rendered as visibly disabled controls, never as dead links.
 */
export function AppShell({ audience, activeKey, title, children }: { audience: Audience; activeKey?: string; title: string; children: ReactNode }) {
  const items = NAV[audience];
  const { primary, more } = splitForMobile(items);
  const [moreOpen, setMoreOpen] = useState(false);

  return (
    <div className="min-h-dvh md:grid md:grid-cols-[15rem_1fr]">
      <aside className="hidden border-r border-ink-700 bg-ink-900 md:block">
        <div className="sticky top-0 flex h-dvh flex-col gap-6 p-5">
          <div>
            <p className="eyebrow">Zeitgeist</p>
            <p className="font-display text-xl text-ivory-50">Private</p>
          </div>
          <nav aria-label={`${audience} navigation`} className="flex flex-col gap-1">
            {items.map((i) => <NavEntry key={i.key} item={i} active={i.key === activeKey} variant="rail" />)}
          </nav>
        </div>
      </aside>

      <div className="flex min-h-dvh flex-col pb-[calc(4.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <header className="sticky top-0 z-30 border-b border-ink-700 bg-ink-950/90 px-5 py-4 backdrop-blur md:px-8">
          <h1 className="font-display text-2xl">{title}</h1>
        </header>
        <main id="main" className="flex-1 px-5 py-6 md:px-8">{children}</main>
      </div>

      <nav aria-label={`${audience} navigation`} className="fixed inset-x-0 bottom-0 z-40 flex border-t border-ink-700 bg-ink-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
        {primary.map((i) => <NavEntry key={i.key} item={i} active={i.key === activeKey} variant="tab" />)}
        {more.length > 0 && (
          <button type="button" onClick={() => setMoreOpen(true)} aria-haspopup="dialog" className="flex min-h-14 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] text-ivory-300 hover:text-ivory-50">
            <MoreHorizontal className="h-5 w-5" aria-hidden />
            <span>More</span>
          </button>
        )}
      </nav>

      {more.length > 0 && (
        <Dialog open={moreOpen} onClose={() => setMoreOpen(false)} title="More">
          <div className="-mx-3 flex flex-col">
            {more.map((i) => <NavEntry key={i.key} item={i} active={i.key === activeKey} variant="sheet" onNavigate={() => setMoreOpen(false)} />)}
          </div>
        </Dialog>
      )}
    </div>
  );
}
