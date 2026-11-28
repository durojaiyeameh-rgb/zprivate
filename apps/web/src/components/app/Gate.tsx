'use client';
import Link from 'next/link';
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import type { Audience } from '@/components/shell/nav-config';
import { Notice, Spinner } from '@/components/ui';
import { api, setCsrfToken } from '@/lib/api';

export interface Me { csrfToken: string; mfaRequired: boolean; user: { email: string; displayName: string | null; roles: string[]; mfaEnabled: boolean; creatorStatus: string | null } }
const MeCtx = createContext<Me | null>(null);
export const useMe = () => useContext(MeCtx);

const STAFF = ['MODERATOR', 'FINANCE_ADMIN', 'SUPPORT_ADMIN', 'SUPER_ADMIN'];

/** Loads the session, then renders the page inside the right shell. The server still authorises every request; this only shapes the UI. */
export function Gate({ audience, activeKey, title, children }: { audience: Audience; activeKey: string; title: string; children: ReactNode }) {
  const [state, setState] = useState<{ kind: 'loading' } | { kind: 'anon' } | { kind: 'ready'; me: Me }>({ kind: 'loading' });
  useEffect(() => {
    api<Me>('/auth/session').then((me) => { setCsrfToken(me.csrfToken); setState({ kind: 'ready', me }); }, () => setState({ kind: 'anon' }));
  }, []);
  let body: ReactNode;
  if (state.kind === 'loading') body = <p className="flex items-center gap-3 text-ivory-300"><Spinner /> Loading…</p>;
  else if (state.kind === 'anon') body = <Notice tone="info" title="Please sign in" action={<Link href="/login" className="text-champagne-400 hover:underline">Sign in</Link>}>You need to be signed in to see this page.</Notice>;
  else if (state.me.mfaRequired) body = <Notice tone="warning" title="Finish signing in">Enter your authentication code on the sign-in page.</Notice>;
  else if (audience === 'admin' && !state.me.user.roles.some((r) => STAFF.includes(r))) body = <Notice tone="danger" title="Staff only">This area is for Zeitgeist staff.</Notice>;
  else if (audience === 'creator' && state.me.user.creatorStatus !== 'APPROVED') body = <Notice tone="info" title="Creator tools" action={<Link href="/studio/apply" className="text-champagne-400 hover:underline">Apply to be a creator</Link>}>These tools open once your creator application is approved.</Notice>;
  else body = <MeCtx.Provider value={state.me}>{children}</MeCtx.Provider>;
  return <AppShell audience={audience} activeKey={activeKey} title={title}>{body}</AppShell>;
}

/** For public pages that behave differently when signed in. */
export function useOptionalSession() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => { api<Me>('/auth/session').then((m) => { setCsrfToken(m.csrfToken); setMe(m); }, () => setMe(null)); }, []);
  return me;
}
