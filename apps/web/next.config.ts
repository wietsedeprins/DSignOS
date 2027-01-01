import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  // The standalone build must also collect files from the workspace packages.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
  // Only the Dockerfile asks for this: CI has checked the types by then.
  typescript: { ignoreBuildErrors: process.env.SKIP_TYPECHECK === '1' },
  // Only for the rewrite below. A proposal of the AI can take longer than the usual 30 seconds.
  experimental: { proxyTimeout: 120_000 },
  // With `pnpm dev` there is no Caddy to put dashboard and API on one origin, so this does it.
  rewrites: () =>
    Promise.resolve(
      process.env.NODE_ENV === 'development'
        ? [
            {
              source: '/api/:path*',
              destination: `${process.env.API_INTERNAL_URL ?? 'http://localhost:4000'}/api/:path*`,
            },
          ]
        : [],
    ),
  // The Content-Security-Policy differs per request: see src/proxy.ts.
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          { key: 'Referrer-Policy', value: 'same-origin' },
          // Only over https does a browser listen to this one.
          { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
          { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), microphone=()' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ]),
};

export default config;
