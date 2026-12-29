import { z } from 'zod';

const YOUTUBE = /(^|\.)(youtube\.com|youtu\.be|youtube-nocookie\.com)$/;

function hostOf(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return '';
  }
}

/** The terms of YouTube do not allow showing its videos in public. */
export const isYouTube = (address: string): boolean => YOUTUBE.test(hostOf(address));

/** A name on the internet, and not a number or something in the network of the customer. */
function isPublicName(address: string): boolean {
  const host = hostOf(address).replace(/\.$/, '');
  return (
    /\.[a-z][a-z0-9-]*$/.test(host) &&
    !/\.(local|localhost|internal|intranet|lan|home|corp|private|home\.arpa)$/.test(host)
  );
}

function hasLogin(address: string): boolean {
  try {
    const { username, password } = new URL(address);
    return username + password !== '';
  } catch {
    return false;
  }
}

/**
 * An address on the internet that a player opens itself. A player stands in the network of the
 * customer, so it must not become a way into that.
 */
export const webAddressSchema = z
  .string()
  .trim()
  .max(2_000)
  .pipe(z.url({ protocol: /^https$/ }))
  .refine(isPublicName, 'Use an address on the internet')
  .refine((address) => !hasLogin(address), 'Leave out the name and password')
  .refine((address) => !isYouTube(address), 'YouTube does not allow showing its videos in public');
