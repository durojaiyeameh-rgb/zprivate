import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, NetworkError, api } from '../src/lib/api';
import { formatKobo } from '../src/lib/money';

describe('formatKobo', () => {
  it('formats integer kobo as naira without float drift', () => {
    expect(formatKobo(350000n)).toContain('3,500');
    expect(formatKobo(0n)).toContain('0');
    expect(formatKobo(123456789012345678n)).toContain('1,234,567,890,123,456');
    expect(formatKobo(1050)).toMatch(/10\.50$/);
  });
});

describe('api client', () => {
  afterEach(() => vi.restoreAllMocks());
  it('parses the unified error envelope', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'ACTIVATION_GATE_CLOSED', message: 'nope', requestId: 'r1' } }), { status: 403 })));
    await expect(api('/x')).rejects.toMatchObject({ status: 403, code: 'ACTIVATION_GATE_CLOSED', requestId: 'r1' });
    await expect(api('/x')).rejects.toBeInstanceOf(ApiError);
  });
  it('surfaces network failure distinctly and always sends credentials', async () => {
    const f = vi.fn(async (..._args: unknown[]) => { throw new TypeError('fetch failed'); });
    vi.stubGlobal('fetch', f);
    await expect(api('/x')).rejects.toBeInstanceOf(NetworkError);
    expect(f.mock.calls[0]?.[1]).toMatchObject({ credentials: 'include' });
  });
});
