import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type Api, ApiError } from './api.js';
import { log, reasonOf } from './log.js';
import type { HandledCommand, Store } from './store.js';

type Outcome = Pick<HandledCommand, 'result' | 'error'>;

export interface Actions {
  refresh: () => void;
  /** Null when this device may not be restarted from a distance. */
  reboot: (() => Promise<void>) | null;
}

/** Through logind: a polkit rule from the installer allows it for the service user. */
export const rebootDevice = async (): Promise<void> => {
  await promisify(execFile)('systemctl', ['reboot']);
};

/**
 * Carries out what the dashboard asks. A command comes again until it is acknowledged, so its id is
 * written to disk first. A restart waits until the acknowledgement has arrived: it would otherwise
 * be the first thing that the device hears after starting, over and over.
 */
export class Commands {
  constructor(
    private readonly store: Store,
    private readonly api: Pick<Api, 'acknowledge'>,
    private readonly actions: Actions,
  ) {}

  async handle(credential: string, commands: { id: string; type: string }[]): Promise<void> {
    for (const { id, type } of commands) {
      if (!this.store.hasHandled(id)) this.store.saveCommand({ id, type, ...this.carryOut(type) });
    }
    let restart = false;
    for (const { id, type, result, error } of this.store.unacknowledged()) {
      try {
        await this.api.acknowledge(credential, id, { result, ...(error !== null && { error }) });
        restart ||= type === 'reboot' && result === 'done';
      } catch (failure) {
        // Withdrawn, expired or unknown: asking again would not help. Otherwise try again later.
        if (!(failure instanceof ApiError) || ![404, 409].includes(failure.status)) throw failure;
      }
      this.store.acknowledged(id);
      log(`Command ${type}: ${result}`);
    }
    if (restart) {
      await this.actions.reboot?.().catch((failure: unknown) => {
        log(`Restarting failed: ${reasonOf(failure)}`);
      });
    }
  }

  private carryOut(type: string): Outcome {
    if (type === 'refresh') {
      this.actions.refresh();
      return { result: 'done', error: null };
    }
    if (type === 'reboot') {
      return this.actions.reboot
        ? { result: 'done', error: null }
        : { result: 'failed', error: 'This device may not be restarted from a distance.' };
    }
    return { result: 'failed', error: 'This player software cannot do that yet.' };
  }
}
