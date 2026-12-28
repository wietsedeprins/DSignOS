import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';

const run = promisify(execFile);

/** Random pixels, so that no two pictures are the same file. */
export const picture = (width = 640, height = 360) =>
  sharp({
    create: {
      width,
      height,
      channels: 3,
      background: '#1f4fd8',
      noise: { type: 'gaussian', mean: 128, sigma: 30 },
    },
  });

interface VideoOptions {
  size?: string;
  rate?: number;
  seconds?: number;
  codec?: string[];
  audio?: string[];
  extension?: string;
}

const H264 = ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'];

/** A moving test pattern with a tone. The title makes every file different. */
export async function video({
  size = '640x360',
  rate = 25,
  seconds = 2,
  codec = H264,
  audio = ['-c:a', 'aac'],
  extension = 'mp4',
}: VideoOptions = {}): Promise<Buffer> {
  return ffmpeg(extension, [
    ...['-f', 'lavfi', '-i', `testsrc=size=${size}:rate=${rate}:duration=${seconds}`],
    ...['-f', 'lavfi', '-i', `sine=duration=${seconds}`],
    ...codec,
    ...audio,
    ...['-metadata', `title=${Math.random()}`],
  ]);
}

/** Like a phone that was held upright: the pixels lie on their side, with a note to turn them. */
export async function rotatedVideo(): Promise<Buffer> {
  const directory = await mkdtemp(path.join(tmpdir(), 'fixture-'));
  try {
    const flat = path.join(directory, 'flat.mp4');
    await run('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:duration=1'],
      ...H264,
      flat,
    ]);
    return await ffmpeg('mp4', ['-display_rotation', '90', '-i', flat, '-c', 'copy']);
  } finally {
    await rm(directory, { recursive: true });
  }
}

async function ffmpeg(extension: string, args: string[]): Promise<Buffer> {
  const directory = await mkdtemp(path.join(tmpdir(), 'fixture-'));
  try {
    const file = path.join(directory, `video.${extension}`);
    await run('ffmpeg', ['-v', 'error', ...args, file]);
    return await readFile(file);
  } finally {
    await rm(directory, { recursive: true });
  }
}

/** Makes an MP4 file larger with a part that every reader skips. */
export function padded(mp4: Buffer, bytes: number): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32BE(bytes);
  header.write('free', 4, 'latin1');
  return Buffer.concat([mp4, header, Buffer.alloc(bytes - 8)]);
}
