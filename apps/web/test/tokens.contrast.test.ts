import { describe, expect, it } from 'vitest';
import { tokens } from '../tailwind.config';
import { contrast } from '../src/lib/contrast';

const { ink, burgundy, ivory, champagne, signal } = tokens;

// [foreground, background, minimum ratio, where it is used]
const AA_TEXT = 4.5;
const AA_UI = 3; // large text / UI component boundaries / focus indicators
const pairs: Array<[string, string, number, string]> = [
  [ivory[100], ink[950], AA_TEXT, 'body text on page'],
  [ivory[100], ink[900], AA_TEXT, 'body text on surfaces'],
  [ivory[100], ink[800], AA_TEXT, 'body text on raised cards'],
  [ivory[400], ink[950], AA_TEXT, 'muted text on page'],
  [ivory[400], ink[900], AA_TEXT, 'muted text on surfaces'],
  [ivory[400], ink[800], AA_TEXT, 'muted text on raised cards'],
  [ivory[50], burgundy[700], AA_TEXT, 'primary button label'],
  [ivory[50], burgundy[600], AA_TEXT, 'primary button label (hover)'],
  [burgundy[300], ink[900], AA_TEXT, 'accent text/links on surfaces'],
  [burgundy[300], ink[950], AA_TEXT, 'accent text/links on page'],
  [champagne[400], ink[950], AA_TEXT, 'eyebrow / metallic text on page'],
  [champagne[400], ink[800], AA_TEXT, 'metallic text on raised cards'],
  [ink[950], champagne[400], AA_TEXT, 'label on metallic button'],
  [signal.success, ink[900], AA_TEXT, 'success text'],
  [signal.warning, ink[900], AA_TEXT, 'warning text'],
  [signal.danger, ink[900], AA_TEXT, 'danger text'],
  [champagne[400], ink[950], AA_UI, 'focus ring against page'],
  [champagne[400], ink[800], AA_UI, 'focus ring against raised surface'],
  [ivory[400], ink[600], AA_UI, 'input border vs page (non-text 3:1 via ivory-400 border)'],
];

describe('design tokens meet WCAG 2.2 AA', () => {
  for (const [fg, bg, min, use] of pairs) {
    it(`${use}: ${fg} on ${bg} ≥ ${min}:1`, () => {
      expect(contrast(fg, bg)).toBeGreaterThanOrEqual(min);
    });
  }
});
