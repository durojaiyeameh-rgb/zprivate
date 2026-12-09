import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NAV, splitForMobile } from '../src/components/shell/nav-config';
import { AppShell } from '../src/components/shell/AppShell';
import { Button, Notice, Switch, TextField } from '../src/components/ui';

vi.mock('next/link', () => ({ default: ({ href, children, ...r }: any) => <a href={href} {...r}>{children}</a> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

describe('Button', () => {
  it('blocks repeat clicks while loading and announces busy state', () => {
    const onClick = vi.fn();
    render(<Button loading onClick={onClick}>Pay</Button>);
    const b = screen.getByRole('button', { name: /pay/i });
    expect(b).toBeDisabled();
    expect(b).toHaveAttribute('aria-busy', 'true');
    fireEvent.click(b);
    expect(onClick).not.toHaveBeenCalled();
  });
  it('defaults to type=button so it never submits a form by accident', () => {
    render(<Button>Go</Button>);
    expect(screen.getByRole('button')).toHaveAttribute('type', 'button');
  });
});

describe('TextField', () => {
  it('associates label, hint and error for assistive tech', () => {
    const { rerender } = render(<TextField label="Email" hint="Private" />);
    const input = screen.getByLabelText('Email');
    expect(input).toHaveAccessibleDescription('Private');
    rerender(<TextField label="Email" hint="Private" error="Invalid" />);
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Invalid');
  });
});

describe('Switch', () => {
  it('is a labelled switch that toggles', () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} label="Discreet notifications" />);
    const s = screen.getByRole('switch', { name: 'Discreet notifications' });
    expect(s).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(s);
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe('Notice', () => {
  it('uses alert for urgent tones and status otherwise', () => {
    const { rerender } = render(<Notice tone="danger" title="x" />);
    expect(screen.getByRole('alert')).toBeInTheDocument();
    rerender(<Notice tone="success" title="x" />);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

describe('AppShell', () => {
  it('has no dead links: available destinations are links, unavailable ones are explicit disabled controls', () => {
    render(<AppShell audience="subscriber" title="Test"><p>content</p></AppShell>);
    const available = NAV.subscriber.filter((i) => i.available);
    const links = screen.queryAllByRole('link');
    const tabs = splitForMobile(NAV.subscriber).primary.filter((i) => i.available);
    expect(links).toHaveLength(available.length + tabs.length); // side rail + mobile tab bar (overflow sits behind More)
    for (const l of links) expect(l.getAttribute('href')).toMatch(/^\//);
    const unavailable = NAV.subscriber.filter((i) => !i.available);
    expect(unavailable.length).toBeGreaterThan(0);
    for (const i of unavailable) for (const b of screen.getAllByRole('button', { name: new RegExp(i.label) })) expect(b).toHaveAttribute('aria-disabled', 'true');
  });
  it('provides labelled navigation landmarks and a main region', () => {
    render(<AppShell audience="creator" title="Studio"><p>content</p></AppShell>);
    expect(screen.getAllByRole('navigation', { name: /creator navigation/i }).length).toBe(2);
    expect(screen.getByRole('main')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /more/i })).toBeInTheDocument(); // creator has 7 items → overflow
  });
});
