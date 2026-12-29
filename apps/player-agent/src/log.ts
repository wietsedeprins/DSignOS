/** journald adds the time. Addresses of downloads and credentials must never get here. */
export const log = (message: string) => console.log(message);

/** The cause says more than "fetch failed", and neither holds an address with a signature. */
export function reasonOf(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const { cause } = error;
  const code = cause instanceof Error && 'code' in cause ? String(cause.code) : undefined;
  return code ? `${error.message} (${code})` : error.message;
}
