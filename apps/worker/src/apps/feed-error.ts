import type { FeedProblem } from '@dsignos/contracts';

/** Why something could not be fetched. The message never holds an address, which can be private. */
export class FeedError extends Error {
  constructor(readonly problem: FeedProblem) {
    super(problem);
  }
}
