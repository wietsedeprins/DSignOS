interface Options {
  /** The storage that browsers load media from and upload to. */
  mediaOrigin: string;
  development: boolean;
}

export function contentSecurityPolicy(nonce: string, options: Options): string {
  const media = new URL(options.mediaOrigin).origin;
  // React needs eval for its error messages during development, and only then.
  const evaluation = options.development ? " 'unsafe-eval'" : '';
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${evaluation}`,
    // The layout editor and the progress bars place things with style attributes.
    "style-src 'self' 'unsafe-inline'",
    // Pexels: the free photos to choose from. A chosen one is copied to the storage first.
    `img-src 'self' data: blob: ${media} https://images.pexels.com`,
    `font-src 'self' ${media}`,
    `media-src 'self' blob: ${media}`,
    `connect-src 'self' ${media}`,
    // The preview of a web page for a screen, in a sandbox and with an origin of its own.
    'frame-src https:',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}
