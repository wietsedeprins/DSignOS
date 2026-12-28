import path from 'node:path';
import type { NextConfig } from 'next';

const config: NextConfig = {
  output: 'standalone',
  // The standalone build must also collect files from the workspace packages.
  outputFileTracingRoot: path.join(import.meta.dirname, '../..'),
  poweredByHeader: false,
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
  headers: () =>
    Promise.resolve([
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Security-Policy',
            value: "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
          },
          { key: 'Referrer-Policy', value: 'same-origin' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
        ],
      },
    ]),
};

export default config;
