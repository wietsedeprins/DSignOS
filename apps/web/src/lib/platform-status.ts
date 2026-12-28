import { type Readiness, readinessSchema } from '@dsignos/contracts';

/** Asks the API for its readiness. Returns null when the API gives no usable answer. */
export async function getPlatformStatus(
  apiUrl = process.env.API_INTERNAL_URL ?? 'http://localhost:4000',
): Promise<Readiness | null> {
  try {
    const response = await fetch(new URL('/health/ready', apiUrl), {
      cache: 'no-store',
      signal: AbortSignal.timeout(5_000),
    });
    // A 503 also carries a report: it says which dependency is down.
    return readinessSchema.parse(await response.json());
  } catch {
    return null;
  }
}
