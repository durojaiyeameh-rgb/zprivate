import type { NextConfig } from 'next';

const config: NextConfig = {
  // cPanel shared hosting has no Node runtime: build a static export. Security headers/CSP live in public/.htaccess.
  output: 'export',
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
  eslint: { ignoreDuringBuilds: true },
};
export default config;
