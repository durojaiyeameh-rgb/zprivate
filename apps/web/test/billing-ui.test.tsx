import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingPanel } from '../src/components/app/billing';
import { PaymentInstructions, naira } from '../src/components/app/bits';
import { FinanceConsole } from '../src/components/app/admin';

vi.mock('next/link', () => ({ default: ({ href, children, ...r }: any) => <a href={href} {...r}>{children}</a> }));

type Handler = (url: string, init?: RequestInit) => { status?: number; body: unknown };
function mockApi(handler: Handler) {
  const calls: Array<{ url: string; method: string; body?: string }> = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).replace(/^.*\/api\/v1/, '');
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body as string | undefined });
    const r = handler(url, init);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }));
  return calls;
}
afterEach(() => vi.unstubAllGlobals());
// jsdom has no <dialog> modal support; emulate just enough for the step-up prompt.
beforeEach(() => {
  const d = HTMLDialogElement.prototype as any;
  d.showModal = function () { this.setAttribute('open', ''); };
  d.close = function () { this.removeAttribute('open'); this.dispatchEvent(new Event('close')); };
});

describe('naira', () => { it('formats kobo', () => { expect(naira(500_000)).toBe('₦5,000'); expect(naira(123_457)).toBe('₦1,234.57'); }); });

describe('PaymentInstructions', () => {
  const i = { paymentId: 'p1', reference: 'ZG-ABCD2345', amountKobo: 500_000, status: 'INITIATED', bank: { bankName: 'TEST BANK', accountName: 'TEST ACCOUNT', accountNumber: '0000000000' }, note: 'Transfer exactly this amount.' };
  it('shows the exact amount, bank and unique reference, with a button to say you have paid', () => {
    const onSent = vi.fn();
    render(<PaymentInstructions i={i} onSent={onSent} sending={false} />);
    expect(screen.getByText('₦5,000')).toBeInTheDocument();
    expect(screen.getByText('ZG-ABCD2345')).toBeInTheDocument();
    expect(screen.getByText('0000000000')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /made the transfer/i }));
    expect(onSent).toHaveBeenCalled();
  });
  it('after the subscriber says they paid it shows pending, not success', () => {
    render(<PaymentInstructions i={{ ...i, status: 'PENDING' }} onSent={() => undefined} sending={false} />);
    expect(screen.queryByRole('button', { name: /made the transfer/i })).toBeNull();
    expect(screen.getByText('pending')).toBeInTheDocument();
  });
});

describe('BillingPanel', () => {
  beforeEach(() => undefined);
  it('lists memberships and payments, explains manual payment, and renews through the API', async () => {
    const calls = mockApi((url, init) => {
      if (url === '/billing/subscriptions' && !init?.method) return { body: [{ id: 's1', tier: 'Basic', creator: 'ada_four', interval: 'MONTHLY', priceKobo: 500_000, status: 'ACTIVE', currentPeriodEnd: '2027-01-05T00:00:00Z', cancelAtPeriodEnd: false }] };
      if (url === '/billing/payments') return { body: [{ id: 'p1', reference: 'ZG-AAAA2222', amountKobo: 500_000, purpose: 'SUBSCRIPTION_CHARGE', status: 'SUCCEEDED', createdAt: '2026-12-05T00:00:00Z', settledAt: null, refundedKobo: 0, failureReason: null }] };
      if (url === '/billing/subscriptions/s1/renew') return { body: { paymentId: 'p2', reference: 'ZG-BBBB3333', amountKobo: 500_000, status: 'INITIATED', bank: { bankName: 'TEST BANK', accountName: 'TEST ACCOUNT', accountNumber: '0000000000' }, note: 'n' } };
      return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'nope' } } };
    });
    render(<BillingPanel />);
    expect(await screen.findByText(/Basic/)).toBeInTheDocument();
    expect(screen.getByText(/finance team confirms it/i)).toBeInTheDocument();
    expect(await screen.findByText('ZG-AAAA2222')).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Renew' })); });
    await waitFor(() => expect(screen.getByText('ZG-BBBB3333')).toBeInTheDocument());
    expect(calls.some((c) => c.url === '/billing/subscriptions/s1/renew' && c.method === 'POST')).toBe(true);
  });
  it('shows a friendly message, not a stack trace, when the API fails', async () => {
    mockApi(() => ({ status: 500, body: { error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } } }));
    render(<BillingPanel />);
    expect((await screen.findAllByText(/Something went wrong on our side/)).length).toBeGreaterThan(0);
  });
});

describe('FinanceConsole', () => {
  it('asks for an authentication code when the API requires step-up, then retries the same action', async () => {
    let confirmed = false, stepped = false;
    const calls = mockApi((url, init) => {
      if (url === '/admin/finance/payments/pending') return { body: [{ id: 'pay1', reference: 'ZG-CCCC4444', amountKobo: 500_000, purpose: 'SUBSCRIPTION_CHARGE', status: 'PENDING', createdAt: '2026-12-05T00:00:00Z', claimedSent: true }] };
      if (url === '/admin/finance/payments/pay1/confirm' && init?.method === 'POST') {
        if (!stepped) return { status: 403, body: { error: { code: 'STEP_UP_REQUIRED', message: 'Confirm your authentication code to continue.' } } };
        confirmed = true; return { body: { status: 'SUCCEEDED' } };
      }
      if (url === '/auth/mfa/verify') { stepped = true; return { body: { ok: true } }; }
      if (url === '/admin/finance/ledger') return { body: { accounts: [], totalDebitKobo: 0, totalCreditKobo: 0, balanced: true } };
      return { body: [] };
    });
    render(<FinanceConsole />);
    expect(await screen.findByText('ZG-CCCC4444')).toBeInTheDocument();
    const confirmBtn = screen.getByRole('button', { name: 'Confirm payment' });
    expect(confirmBtn).toBeDisabled(); // cannot confirm without a bank reference and amount
    fireEvent.change(screen.getByLabelText('Bank reference'), { target: { value: 'BANKREF000001' } });
    fireEvent.change(screen.getByLabelText(/Amount received/), { target: { value: '5000' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm payment' })); });
    const code = await screen.findByLabelText(/Authentication code/);
    fireEvent.change(code, { target: { value: '123456' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm' })); });
    await waitFor(() => expect(confirmed).toBe(true));
    const body = JSON.parse(calls.filter((c) => c.url.endsWith('/confirm')).pop()!.body!);
    expect(body).toEqual({ bankReference: 'BANKREF000001', receivedKobo: 500_000 });
  });
});
