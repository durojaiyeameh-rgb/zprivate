'use client';
import { useState } from 'react';
import { AppShell } from '@/components/shell/AppShell';
import { Avatar, Badge, Button, Card, Dialog, Notice, Skeleton, Switch, TextField } from '@/components/ui';
import { formatKobo } from '@/lib/money';
import { tokens } from '../../../tailwind.config';

export function DesignSystemGallery() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [on, setOn] = useState(true);
  const [email, setEmail] = useState('');
  const invalid = email.length > 0 && !/^\S+@\S+\.\S+$/.test(email);

  return (
    <AppShell audience="creator" activeKey="overview" title="Design system">
      <div className="mx-auto max-w-3xl space-y-12">
        <section aria-labelledby="c" className="space-y-4">
          <h2 id="c" className="text-2xl">Colour</h2>
          {Object.entries(tokens).map(([name, scale]) => (
            <div key={name}>
              <p className="eyebrow mb-2">{name}</p>
              <div className="flex flex-wrap gap-2">
                {Object.entries(scale).map(([step, hex]) => (
                  <div key={step} className="w-16 text-center text-[10px] text-ivory-400">
                    <div className="h-10 rounded border border-ink-600" style={{ background: hex as string }} />
                    {step}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>

        <section aria-labelledby="t" className="space-y-3">
          <h2 id="t" className="text-2xl">Type</h2>
          <p className="font-display text-5xl">Your world.</p>
          <p className="font-display text-2xl text-ivory-200">Editorial serif for display, Inter for interface.</p>
          <p className="eyebrow">Eyebrow label</p>
          <p className="text-ivory-300">Body copy sits at ivory-100/300 on charcoal for comfortable long-form reading. {formatKobo(350000n)} / month</p>
        </section>

        <section aria-labelledby="b" className="space-y-4">
          <h2 id="b" className="text-2xl">Buttons</h2>
          <div className="flex flex-wrap gap-3">
            <Button>Primary</Button>
            <Button variant="metal">Metal</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
            <Button disabled>Disabled</Button>
            <Button loading={loading} onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 1200); }}>
              {loading ? 'Working…' : 'Try loading state'}
            </Button>
          </div>
        </section>

        <section aria-labelledby="f" className="space-y-4">
          <h2 id="f" className="text-2xl">Form controls</h2>
          <Card className="space-y-5">
            <TextField label="Email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} hint="We’ll never show this publicly." error={invalid ? 'Enter a valid email address.' : undefined} required />
            <Switch checked={on} onChange={setOn} label="Discreet notifications" description="Previews never reveal creator or content names." />
          </Card>
        </section>

        <section aria-labelledby="s" className="space-y-4">
          <h2 id="s" className="text-2xl">Status &amp; feedback</h2>
          <div className="flex flex-wrap items-center gap-2">
            <Badge>Neutral</Badge><Badge tone="accent">Accent</Badge><Badge tone="metal">Verified</Badge>
            <Badge tone="success">Approved</Badge><Badge tone="warning">In review</Badge><Badge tone="danger">Suspended</Badge>
            <Avatar name="Velvet Hour" />
          </div>
          <Notice tone="success" title="Saved">Your changes were saved.</Notice>
          <Notice tone="warning" title="Verification pending">We’ll notify you when review completes.</Notice>
          <Notice tone="danger" title="Couldn’t save" action={<Button size="sm" variant="secondary">Retry</Button>}>Please try again.</Notice>
          <div className="space-y-2"><Skeleton className="h-4 w-1/2" /><Skeleton className="h-20 w-full" /></div>
          <Button variant="secondary" onClick={() => setOpen(true)}>Open dialog</Button>
          <Dialog open={open} onClose={() => setOpen(false)} title="Cancel membership?" footer={<><Button variant="ghost" onClick={() => setOpen(false)}>Keep membership</Button><Button variant="danger" onClick={() => setOpen(false)}>Cancel at period end</Button></>}>
            You’ll keep access until the end of your current billing period. Cancelling is always one step and never hidden.
          </Dialog>
        </section>
      </div>
    </AppShell>
  );
}
