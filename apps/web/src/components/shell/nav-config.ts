import { BarChart3, BookOpen, Newspaper, Building2, Compass, Crown, Flag, Heart, Image as ImageIcon, Inbox, Landmark, LayoutDashboard, Clapperboard, Settings, ShieldCheck, ScrollText, TestTube, User, Users, Wallet, type LucideIcon } from 'lucide-react';

export type Audience = 'subscriber' | 'creator' | 'admin';

export interface NavItem {
  key: string;
  label: string;
  href: string;
  icon: LucideIcon;
  /** false → rendered as a visibly disabled control (never a dead link). */
  available: boolean;
  /** Build stage that ships this destination (shown on disabled items). */
  stage: number;
}

export const NAV: Record<Audience, NavItem[]> = {
  subscriber: [
    { key: 'feed', label: 'Community', href: '/feed', icon: Newspaper, available: true, stage: 7 },
    { key: 'circle', label: 'Circle', href: '/circle', icon: BookOpen, available: true, stage: 7 },
    { key: 'discover', label: 'Discover', href: '/discover', icon: Compass, available: true, stage: 3 },
    { key: 'following', label: 'Following', href: '/following', icon: Heart, available: false, stage: 3 },
    { key: 'memberships', label: 'Memberships', href: '/billing', icon: Crown, available: true, stage: 4 },
    { key: 'inbox', label: 'Inbox', href: '/inbox', icon: Inbox, available: true, stage: 6 },
    { key: 'profile', label: 'Profile', href: '/account', icon: User, available: true, stage: 2 },
  ],
  creator: [
    { key: 'overview', label: 'Overview', href: '/studio', icon: LayoutDashboard, available: false, stage: 5 },
    { key: 'content', label: 'Content', href: '/studio/content', icon: ImageIcon, available: true, stage: 3 },
    { key: 'programmes', label: 'Programmes', href: '/studio/programmes', icon: Clapperboard, available: false, stage: 3 },
    { key: 'members', label: 'Members', href: '/studio/members', icon: Users, available: false, stage: 5 },
    { key: 'earnings', label: 'Earnings', href: '/studio/earnings', icon: Wallet, available: true, stage: 4 },
    { key: 'analytics', label: 'Analytics', href: '/studio/analytics', icon: BarChart3, available: true, stage: 6 },
    { key: 'settings', label: 'Settings', href: '/studio/settings', icon: Settings, available: false, stage: 5 },
  ],
  admin: [
    { key: 'overview', label: 'Overview', href: '/admin', icon: LayoutDashboard, available: true, stage: 5 },
    { key: 'feed', label: 'Content engine', href: '/admin/feed', icon: Newspaper, available: true, stage: 7 },
    { key: 'users', label: 'Users', href: '/admin/users', icon: Users, available: true, stage: 5 },
    { key: 'creators', label: 'Creators', href: '/admin/creators', icon: Crown, available: true, stage: 2 },
    { key: 'leads', label: 'Leads', href: '/admin/leads', icon: Inbox, available: true, stage: 5 },
    { key: 'studios', label: 'Studios', href: '/admin/studios', icon: Building2, available: false, stage: 5 },
    { key: 'moderation', label: 'Moderation', href: '/admin/moderation', icon: ShieldCheck, available: true, stage: 3 },
    { key: 'finance', label: 'Finance', href: '/admin/finance', icon: Landmark, available: true, stage: 4 },
    { key: 'disclaimers', label: 'Disclaimers', href: '/admin/disclaimers', icon: ScrollText, available: true, stage: 5 },
    { key: 'qa', label: 'QA accounts', href: '/admin/qa', icon: TestTube, available: true, stage: 5 },
    { key: 'reports', label: 'Reports', href: '/admin/reports', icon: Flag, available: true, stage: 6 },
    { key: 'security', label: 'Malware security', href: '/admin/security', icon: ShieldCheck, available: true, stage: 6 },
    { key: 'compliance', label: 'Legal & compliance', href: '/admin/compliance', icon: Landmark, available: true, stage: 6 },
    { key: 'settings', label: 'Settings', href: '/admin/settings', icon: Settings, available: true, stage: 5 },
  ],
};

/** Mobile bottom bar shows at most this many destinations; the rest go behind "More". */
export const MOBILE_PRIMARY_LIMIT = 5;

export function splitForMobile(items: NavItem[]): { primary: NavItem[]; more: NavItem[] } {
  if (items.length <= MOBILE_PRIMARY_LIMIT) return { primary: items, more: [] };
  return { primary: items.slice(0, MOBILE_PRIMARY_LIMIT - 1), more: items.slice(MOBILE_PRIMARY_LIMIT - 1) };
}
