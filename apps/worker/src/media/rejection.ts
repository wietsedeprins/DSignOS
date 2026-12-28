import type { RejectionReason } from '@dsignos/contracts';

/** The file itself is no good, so trying again cannot help. Any other error is worth a retry. */
export class MediaRejection extends Error {
  constructor(
    readonly reason: RejectionReason,
    readonly duplicateOfId: string | null = null,
    options?: ErrorOptions,
  ) {
    super(`Media rejected: ${reason}`, options);
  }
}
