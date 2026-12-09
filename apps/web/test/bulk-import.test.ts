import { describe, expect, it } from 'vitest';
import { normaliseDate, sheetToRows } from '@/components/app/admin';

describe('creator Excel import parsing', () => {
  const head = ['#', 'email', 'consent_note', 'consent_date', 'display_name', 'username', 'bio', 'tags'];
  it('maps the labelled columns, keeps the # label, and converts Excel dates', () => {
    const { rows, missing } = sheetToRows([head, [7, 'ada@example.com', 'replied by email', new Date(Date.UTC(2026, 11, 1)), 'Ada', 'ada_s', 'Hi', 'comedy, lifestyle']]);
    expect(missing).toEqual([]);
    expect(rows).toEqual([{ row: 7, email: 'ada@example.com', consentNote: 'replied by email', consentDate: '2026-12-01', displayName: 'Ada', username: 'ada_s', bio: 'Hi', tags: 'comedy, lifestyle' }]);
  });
  it('matches headers without case or spacing, numbers unlabeled rows by sheet row, and drops empty rows', () => {
    const { rows } = sheetToRows([['Email', 'Consent Note', 'Consent-Date'], ['a@example.com', 'x', '01/12/2026'], [null, null, null], ['b@example.com', 'y', '2026-12-02']]);
    expect(rows.map((r) => [r.row, r.email, r.consentDate])).toEqual([[2, 'a@example.com', '2026-12-01'], [4, 'b@example.com', '2026-12-02']]);
  });
  it('reports missing required columns and leaves unrecognised dates for the server to reject', () => {
    expect(sheetToRows([['email', 'bio']]).missing).toEqual(['consent_note', 'consent_date']);
    expect(normaliseDate('last Tuesday')).toBe('last Tuesday');
  });
});
