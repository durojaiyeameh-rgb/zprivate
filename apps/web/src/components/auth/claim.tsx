'use client';
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';

export function ClaimPage() {
  const token = useSearchParams().get('token') ?? '';
  const [state, setState] = useState<'working' | 'ok' | 'bad'>(token ? 'working' : 'bad');
  const [email, setEmail] = useState('');
  const started = useRef(false);
  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    api<{ email: string }>('/listings/claim', { method: 'POST', body: JSON.stringify({ token }) }).then((r) => { setEmail(r.email); setState('ok'); }, () => setState('bad'));
  }, [token]);
  if (state === 'working') return <p className="text-ivory-300">Confirming your email…</p>;
  if (state === 'ok') return (
    <div className="space-y-4 text-ivory-200">
      <p className="font-medium">Email confirmed. Your page is claimed.</p>
      <p className="text-sm text-ivory-300">Next, create your account with {email} and complete verification. A person checks that you are an adult before your page goes live.</p>
      <a href={`/register/?email=${encodeURIComponent(email)}`} className="inline-flex min-h-11 items-center rounded-md bg-champagne-400 px-5 font-medium text-ink-950 hover:bg-champagne-300">Create my account</a>
    </div>
  );
  return <p className="text-ivory-200">This link is invalid or has expired. Enter your email on the <a className="text-champagne-400 underline" href="/">home page</a> to get a new one.</p>;
}
