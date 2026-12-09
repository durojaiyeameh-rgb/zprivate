import { describe, expect, it } from 'vitest';
import { NAV, splitForMobile } from '../src/components/shell/nav-config';

describe('navigation matches the product brief', () => {
  it('subscriber: Community | Circle | Discover | Following | Memberships | Inbox | Profile', () => {
    expect(NAV.subscriber.map((i) => i.label)).toEqual(['Community', 'Circle', 'Discover', 'Following', 'Memberships', 'Inbox', 'Profile']);
  });
  it('creator: Overview | Content | Programmes | Members | Earnings | Analytics | Settings', () => {
    expect(NAV.creator.map((i) => i.label)).toEqual(['Overview', 'Content', 'Programmes', 'Members', 'Earnings', 'Analytics', 'Settings']);
  });
  it('admin: Overview | Content engine | Users | Creators | Leads | Studios | Moderation | Finance | Disclaimers | QA accounts | Reports | Malware security | Legal & compliance | Settings', () => {
    expect(NAV.admin.map((i) => i.label)).toEqual(['Overview', 'Content engine', 'Users', 'Creators', 'Leads', 'Studios', 'Moderation', 'Finance', 'Disclaimers', 'QA accounts', 'Reports', 'Malware security', 'Legal & compliance', 'Settings']);
  });
  it('every available destination has a real page in the app', async () => {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    for (const items of Object.values(NAV))
      for (const i of items.filter((x) => x.available)) expect(existsSync(join(__dirname, '../src/app', i.href, 'page.tsx')), `${i.href} has no page`).toBe(true);
  });
  it('every item has a unique key and an href', () => {
    for (const items of Object.values(NAV)) {
      expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
      for (const i of items) expect(i.href.startsWith('/')).toBe(true);
    }
  });
  it('mobile shows ≤5 tabs and moves the overflow behind More', () => {
    const sub = splitForMobile(NAV.subscriber);
    expect(sub.primary.length).toBe(4);
    expect([...sub.primary, ...sub.more]).toEqual(NAV.subscriber);
    const c = splitForMobile(NAV.creator);
    expect(c.primary.length).toBe(4);
    expect(c.more.length).toBe(3);
    expect([...c.primary, ...c.more]).toEqual(NAV.creator);
  });
});
