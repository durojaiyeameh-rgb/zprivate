import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LoginForm, RegistrationClosedProbe } from '@/components/auth/forms';
import { setCsrfToken } from '@/lib/api';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));

afterEach(() => { vi.restoreAllMocks(); setCsrfToken(null); });

describe('auth forms', () => {
  it('registration is closed in the UI unless explicitly opened (fail-closed)', () => {
    render(<RegistrationClosedProbe />);
    expect(screen.getByText(/Registration is not open yet/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /create account/i })).toBeNull();
  });

  it('login shows the server message on bad credentials and keeps the button usable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' } }), { status: 401 }));
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/email/i), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/password/i), 'whatever-long-1');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Email or password is incorrect.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: /sign in/i })).toBeEnabled());
  });

  it('login moves to the code step when MFA is required and sends the CSRF token afterwards', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ csrfToken: 'csrf-123', mfaRequired: true }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ status: 'ok' }), { status: 200 }));
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText(/email/i), 'a@b.co');
    await userEvent.type(screen.getByLabelText(/password/i), 'whatever-long-1');
    await userEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await userEvent.type(await screen.findByLabelText(/authentication or recovery code/i), '123456');
    await userEvent.click(screen.getByRole('button', { name: /verify/i }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const headers = (fetchMock.mock.calls[1][1] as RequestInit).headers as Record<string, string>;
    expect(headers['x-csrf-token']).toBe('csrf-123');
    expect((fetchMock.mock.calls[1][1] as RequestInit).credentials).toBe('include');
  });
});
