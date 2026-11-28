'use client';
import { useEffect, useState } from 'react';
import { Button, Notice } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/use-api';
import { ErrorNotice, Loading } from './bits';

interface Item { key: string; label: string; value: string; default: string; required: boolean }
interface View { items: Item[] }
const area = 'min-h-24 w-full rounded-md border border-ink-600 bg-ink-900 px-3.5 py-2.5 text-ivory-100';

/** Every disclaimer on the website, edited in one place and saved with one button. */
export function DisclaimersConsole() {
  const v = useLoad<View>('/admin/site/texts');
  const act = useAction();
  const [vals, setVals] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (v.data) setVals(Object.fromEntries(v.data.items.map((i) => [i.key, i.value]))); }, [v.data]);
  const put = (body: unknown) => api<View>('/admin/site/texts', { method: 'PUT', body: JSON.stringify(body) });
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <p className="text-sm text-ivory-400">These notices appear across the public site. Changes go live straight away. The two sample-profile notices must stay in place because they tell visitors the sample profiles are fictional.</p>
      {act.error && <Notice tone="danger">{act.error}</Notice>}
      {saved && <Notice tone="success">Saved. The website now shows this wording.</Notice>}
      {v.loading ? <Loading /> : v.error ? <ErrorNotice error={v.error} /> : v.data && (
        <form className="space-y-6" onSubmit={(e) => { e.preventDefault(); setSaved(false); act.run('save', () => put({ texts: vals }), () => { setSaved(true); v.reload(); }); }}>
          {v.data.items.map((i) => (
            <div key={i.key} className="space-y-1.5">
              <label htmlFor={i.key} className="block text-sm font-medium text-ivory-200">{i.label}{i.required && <span className="ml-2 text-xs text-champagne-400">required</span>}</label>
              <textarea id={i.key} className={area} maxLength={1000} value={vals[i.key] ?? ''} onChange={(e) => setVals({ ...vals, [i.key]: e.target.value })} />
              {vals[i.key] !== i.default && <button type="button" className="text-xs text-champagne-400 hover:underline" onClick={() => setVals({ ...vals, [i.key]: i.default })}>Use the original wording</button>}
            </div>
          ))}
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="metal" loading={act.busy === 'save'}>Save all disclaimers</Button>
            <Button type="button" variant="secondary" loading={act.busy === 'reset'} onClick={() => { setSaved(false); act.run('reset', () => put({ reset: true }), () => { setSaved(true); v.reload(); }); }}>Reset everything to the originals</Button>
          </div>
        </form>
      )}
      {act.stepUp}
    </div>
  );
}
