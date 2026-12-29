import { execFile } from 'node:child_process';
import { log } from './log.js';

/**
 * Tells systemd that this process is alive. When the messages stop, systemd restarts it. Does
 * nothing outside systemd. Node.js cannot write to this kind of socket itself.
 */
export function notifySystemd(message: 'READY=1' | 'WATCHDOG=1'): void {
  if (process.env.NOTIFY_SOCKET === undefined) return;
  execFile('systemd-notify', [message], (error) => {
    if (error) log(`systemd-notify failed: ${error.message}`);
  });
}
