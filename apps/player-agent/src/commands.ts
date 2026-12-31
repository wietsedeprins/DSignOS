import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { type Api, ApiError, type Command } from './api.js';
import { log, reasonOf } from './log.js';
import type { HandledCommand, Store } from './store.js';

type Outcome = Pick<HandledCommand, 'result' | 'error'>;

export interface Actions {
  refresh: () => void;
  /** Null when this device may not be restarted from a distance. */
  reboot: (() => Promise<void>) | null;
  setVolume: (volume: number) => void;
  /** Null to follow the opening hours again. */
  switchTv: (power: 'on' | 'off' | null) => void;
  /** A JPEG of what the page shows. Rejects when the page does not respond. */
  screenshot: () => Promise<Buffer>;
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
    private readonly api: Pick<Api, 'acknowledge' | 'sendScreenshot'>,
    private readonly actions: Actions,
  ) {}

  async handle(credential: string, commands: Command[]): Promise<void> {
    let problem: Error | null = null;
    for (const command of commands) {
      const { id, type } = command;
      if (this.store.hasHandled(id)) continue;
      try {
        const outcome =
          type === 'screenshot'
            ? await this.takeScreenshot(credential, id)
            : this.carryOut(command);
        this.store.saveCommand({ id, type, ...outcome });
      } catch (error) {
        // The connection failed. The command comes again, and must not hold up the others.
        problem = error as Error;
      }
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
    if (problem) throw problem;
  }

  /** Throws when it is worth trying again. The same picture twice does no harm. */
  private async takeScreenshot(credential: string, id: string): Promise<Outcome> {
    let picture: Buffer;
    try {
      picture = await this.actions.screenshot();
    } catch (error) {
      return { result: 'failed', error: reasonOf(error) };
    }
    try {
      await this.api.sendScreenshot(credential, id, picture);
      return { result: 'done', error: null };
    } catch (error) {
      const isRefused = error instanceof ApiError && error.status < 500 && error.status !== 429;
      if (!isRefused) throw error;
      return { result: 'failed', error: 'The server refused the screenshot.' };
    }
  }

  private carryOut({ type, volume }: Command): Outcome {
    if (type === 'refresh') {
      this.actions.refresh();
      return { result: 'done', error: null };
    }
    if (type === 'reboot') {
      return this.actions.reboot
        ? { result: 'done', error: null }
        : { result: 'failed', error: 'This device may not be restarted from a distance.' };
    }
    if (type === 'set_volume' && volume !== undefined) {
      this.actions.setVolume(volume);
      return { result: 'done', error: null };
    }
    if (type === 'tv_on' || type === 'tv_off' || type === 'tv_auto') {
      this.actions.switchTv(type === 'tv_auto' ? null : type === 'tv_on' ? 'on' : 'off');
      return { result: 'done', error: null };
    }
    return { result: 'failed', error: 'This player software cannot do that yet.' };
  }
}
