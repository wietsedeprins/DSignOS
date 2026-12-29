import { MAX_AUDIO_SECONDS, type UploadMimeType } from '@dsignos/contracts';
import { z } from 'zod';
import { MediaRejection } from './rejection.js';
import { runTool } from './tools.js';

/** How ffmpeg calls each format. */
const FORMATS: Partial<Record<UploadMimeType, string>> = {
  'audio/mpeg': 'mp3',
  'audio/mp4': 'mov',
  'audio/aac': 'aac',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
  'audio/ogg': 'ogg',
};
const BITRATE = 192_000;
/** As loud as the large music services make it, so that no track is suddenly louder. */
const LOUDNESS = 'loudnorm=I=-16:TP=-1.5:LRA=11';
const MINUTE = 60_000;

const probeSchema = z.object({
  streams: z.array(z.object({ codec_type: z.string().optional() })),
  format: z.object({ duration: z.coerce.number() }),
});

/** Reads this one file in this format, whatever addresses or formats are hidden in it. */
function limitsFor(type: UploadMimeType): string[] {
  const format = FORMATS[type];
  if (!format) throw new Error(`${type} is not sound`);
  return ['-v', 'error', '-protocol_whitelist', 'file', '-f', format];
}

export async function secondsOf(file: string, type: UploadMimeType): Promise<number> {
  const output = await runTool('ffprobe', [
    ...limitsFor(type),
    ...['-show_streams', '-show_format', '-of', 'json', file],
  ]);
  const { data } = probeSchema.safeParse(JSON.parse(output.toString()));
  const hasSound = data?.streams.some(({ codec_type }) => codec_type === 'audio');
  if (!data || !hasSound || !(data.format.duration > 0)) throw new MediaRejection('damaged');
  if (data.format.duration > MAX_AUDIO_SECONDS) throw new MediaRejection('audio_too_long');
  return data.format.duration;
}

/** Without the cover and everything else that is hidden in it. */
export async function convertAudio(
  file: string,
  type: UploadMimeType,
  seconds: number,
  out: string,
): Promise<void> {
  await runTool(
    'ffmpeg',
    [
      ...[...limitsFor(type), '-i', file, '-map', '0:a:0', '-vn', '-af', LOUDNESS],
      ...['-c:a', 'aac', '-b:a', String(BITRATE), '-ac', '2', '-ar', '48000'],
      ...['-t', String(MAX_AUDIO_SECONDS), '-map_metadata', '-1', '-map_chapters', '-1'],
      ...['-movflags', '+faststart', '-f', 'mp4', out],
    ],
    { timeoutMs: Math.max(5 * MINUTE, seconds * 1000) },
  );
}
