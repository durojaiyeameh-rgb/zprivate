import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RegistrationClosedProbe, Unsubscribe } from '@/components/auth/forms';
import { ReferralCard } from '@/components/app/feed';

afterEach(() => { vi.restoreAllMocks(); });

describe('referral UI', () => {
  it('the sign-up form tells every new member about the N100 reward and the 24-hour rule', () => {
    render(<RegistrationClosedProbe />);
    expect(screen.getByText(/within 24 hours of signing up/i)).toBeInTheDocument();
    expect(screen.getAllByText(/₦100/).length).toBeGreaterThan(0);
  });

  it('the invite card shows the member link and real totals from the API', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ code: 'ABCD2345', link: 'https://private.zeitgeist.ng/register/?ref=ABCD2345', invited: 3, rewarded: 2, stillInWindow: 1, earnedKobo: 20000, bonusKobo: 10000, windowHours: 24, dailyCap: 25 }), { status: 200 }));
    render(<ReferralCard />);
    expect(await screen.findByTestId('invite-link')).toHaveTextContent('ref=ABCD2345');
    expect(screen.getByText(/Earned ₦200/)).toBeInTheDocument();
  });

  it('the unsubscribe page offers a single clear button', () => {
    render(<Unsubscribe />);
    expect(screen.getByRole('button', { name: /unsubscribe/i })).toBeEnabled();
  });
});
