import type { Config } from 'tailwindcss';

/**
 * ZEITGEIST PRIVATE design tokens.
 * Charcoal/near-black surfaces, deep burgundy accents, warm ivory type, restrained champagne metal.
 * Every text/background pairing used by components is asserted ≥ WCAG AA in test/tokens.contrast.test.ts.
 */
export const tokens = {
  ink: { 950: '#0B0A0B', 900: '#121113', 850: '#17151A', 800: '#1D1A1F', 700: '#2A262D', 600: '#3A353E', 500: '#524B58' },
  burgundy: { 900: '#2B0A14', 800: '#4A0F22', 700: '#6B1530', 600: '#861C3C', 500: '#A22A4D', 400: '#D0607F', 300: '#E58AA3' },
  ivory: { 50: '#FBF7EF', 100: '#F3EDE0', 200: '#E4DCCB', 300: '#CFC5B0', 400: '#ABA190', 500: '#857D6E' },
  champagne: { 300: '#E0CB98', 400: '#C9AE72', 500: '#B79A62', 600: '#8C7547' },
  signal: { success: '#7FB89A', warning: '#E0B15C', danger: '#E5857F' },
} as const;

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: tokens,
      fontFamily: {
        display: ['"Fraunces Variable"', 'Georgia', 'serif'],
        sans: ['"Inter Variable"', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'],
      },
      letterSpacing: { eyebrow: '0.22em' },
      boxShadow: {
        card: '0 1px 0 0 rgba(243,237,224,0.04) inset, 0 12px 32px -16px rgba(0,0,0,0.7)',
        ring: '0 0 0 2px #0B0A0B, 0 0 0 4px #C9AE72',
      },
      transitionTimingFunction: { luxe: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      keyframes: {
        rise: { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'translateY(0)' } },
        shimmer: { '100%': { transform: 'translateX(100%)' } },
      },
      animation: { rise: 'rise 600ms cubic-bezier(0.22,1,0.36,1) both', shimmer: 'shimmer 1.6s infinite' },
    },
  },
  plugins: [],
};
export default config;
