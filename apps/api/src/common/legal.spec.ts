import { assertLegalTextsPublished } from './legal';

describe('legal-text gate', () => {
  it('blocks in production until both texts have a published version', () => {
    expect(() => assertLegalTextsPublished({ isProd: true, TERMS_VERSION: '0-unpublished', PRIVACY_VERSION: '2026-12-01' })).toThrow();
    expect(() => assertLegalTextsPublished({ isProd: true, TERMS_VERSION: '2026-12-01', PRIVACY_VERSION: '0-unpublished' })).toThrow();
    expect(() => assertLegalTextsPublished({ isProd: true, TERMS_VERSION: '2026-12-01', PRIVACY_VERSION: '2026-12-01' })).not.toThrow();
  });
  it('does not affect development or tests', () => {
    expect(() => assertLegalTextsPublished({ isProd: false, TERMS_VERSION: '0-unpublished', PRIVACY_VERSION: '0-unpublished' })).not.toThrow();
  });
});
