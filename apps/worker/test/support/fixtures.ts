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

/** A tone of two seconds, with a title. */
export const sound = (extension: 'mp3' | 'm4a' | 'aac' | 'wav' | 'flac' | 'ogg'): Promise<Buffer> =>
  ffmpeg(extension, [
    ...[
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${300 + Math.floor(Math.random() * 3_000)}:duration=2`,
    ],
    ...['-metadata', `title=Geheime titel ${Math.random()}`],
  ]);

/** Like a phone that was held upright: the pixels lie on their side, with a note to turn them. */
export async function rotatedVideo(codec = H264): Promise<Buffer> {
  const directory = await mkdtemp(path.join(tmpdir(), 'fixture-'));
  try {
    const flat = path.join(directory, 'flat.mp4');
    await run('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x360:duration=1'],
      ...codec,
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

/** A PDF with one word on each page, in one of the fonts that every reader has. */
export function pdf(pages: string[], extra = ''): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${4 + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...pages.flatMap((word, i) => {
      const drawing = `BT /F1 72 Tf 100 100 Td (${word}) Tj ET`;
      return [
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 960 540] /Contents ${5 + 2 * i} 0 R
           /Resources << /Font << /F1 3 0 R >> >> >>`,
        `<< /Length ${drawing.length} >>\nstream\n${drawing}\nendstream`,
      ];
    }),
  ];
  let text = '%PDF-1.4\n';
  const places = objects.map((object, index) => {
    const at = text.length;
    text += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return at;
  });
  const table = places.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.from(
    `${text}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${table}` +
      `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R ${extra} >>\n` +
      `startxref\n${text.length}\n%%EOF\n`,
    'latin1',
  );
}

/** The same with a password that nobody told us. */
export const lockedPdf = (): Buffer => {
  const secret = '61'.repeat(32);
  return pdf(
    ['X'],
    `/ID [<${secret}> <${secret}>]
     /Encrypt << /Filter /Standard /V 1 /R 2 /P -4 /O <${secret}> /U <${secret}> >>`,
  );
};
