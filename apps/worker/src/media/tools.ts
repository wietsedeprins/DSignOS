import { execFile } from 'node:child_process';
import { constants, setPriority } from 'node:os';
import { UnrecoverableError } from 'bullmq';
import { MediaRejection } from './rejection.js';

export type Tool = 'ffmpeg' | 'ffprobe' | 'pdfinfo' | 'pdftoppm';

interface Options {
  timeoutMs?: number;
  /** What to do with an exit code. Without this, the file is damaged. */
  onError?: (message: string) => MediaRejection;
}

/** The programs read files of strangers, so they do not get to see our settings and passwords. */
const ENVIRONMENT = { PATH: process.env.PATH, HOME: '/tmp', LANG: 'C.UTF-8' };
const TIMEOUT = 60_000;

/** Runs a program that reads a file of a user, and gives back what it wrote. */
export function runTool(name: Tool, args: string[], options: Options = {}): Promise<Buffer> {
  const { timeoutMs = TIMEOUT, onError = () => new MediaRejection('damaged') } = options;
  return new Promise((resolve, reject) => {
    const child = execFile(
      name,
      args,
      {
        ...{ encoding: 'buffer', env: ENVIRONMENT, timeout: timeoutMs, killSignal: 'SIGKILL' },
        maxBuffer: 32 * 1024 * 1024,
      },
      (error, stdout, stderr) => {
        if (!error) return resolve(stdout);
        // With an exit code, the tool ran and could not read the file. Otherwise the tool is missing
        // or took too long, which is not the fault of the user.
        if (typeof error.code === 'number') {
          const rejection = onError(stderr.toString());
          rejection.cause = error;
          return reject(rejection);
        }
        if (typeof error.code === 'string') {
          return reject(new Error(`${name} did not run: ${error.code}`, { cause: error }));
        }
        // Another attempt would take just as long.
        reject(new UnrecoverableError(`${name} took too long`));
      },
    );
    // The rest of the worker, and everything else on the machine, goes first.
    if (child.pid) lowerPriority(child.pid);
  });
}

function lowerPriority(pid: number): void {
  try {
    setPriority(pid, constants.priority.PRIORITY_LOW);
  } catch {
    // It has already finished.
  }
}

/** Tells at startup what will fail, instead of at the first upload. */
export async function missingTools(): Promise<Tool[]> {
  const missing: Tool[] = [];
  for (const name of ['ffmpeg', 'ffprobe', 'pdfinfo', 'pdftoppm'] as const) {
    const flag = name.startsWith('ff') ? '-version' : '-v';
    await runTool(name, [flag]).catch(() => missing.push(name));
  }
  return missing;
}
