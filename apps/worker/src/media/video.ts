import {
  MAX_MEDIA_BYTES,
  MAX_SOURCE_VIDEO_PIXELS,
  MAX_VIDEO,
  type UploadMimeType,
} from '@dsignos/contracts';
import { z } from 'zod';
import { type Inspection, makeThumbnail } from './image.js';
import { MediaRejection } from './rejection.js';
import { runTool } from './tools.js';

const VIDEO_PROFILES = ['Constrained Baseline', 'Baseline', 'Main', 'High'];
const AUDIO_CODECS = ['aac', 'mp3'];

/** How ffmpeg calls each format. An animated GIF is a video too. */
const FORMATS: Partial<Record<UploadMimeType, string>> = {
  'video/mp4': 'mov',
  'video/quicktime': 'mov',
  'video/webm': 'matroska',
  'video/x-matroska': 'matroska',
  'video/x-msvideo': 'avi',
  'video/x-ms-wmv': 'asf',
  'video/mpeg': 'mpeg',
  'image/gif': 'gif',
};

/** Reads this one file in this format, whatever addresses or formats are hidden in it. */
function limitsFor(type: UploadMimeType): string[] {
  const format = FORMATS[type];
  if (!format) throw new Error(`${type} is not a video`);
  return ['-v', 'error', '-protocol_whitelist', 'file', '-f', format];
}

const MINUTE = 60_000;
/** Some cameras write 60.02 frames per second. */
const FRAME_RATE_MARGIN = 0.5;
/** Enough for sharp text and busy pictures, and little enough for a Raspberry Pi on wifi. */
const MAX_VIDEO_BITRATE = 10_000_000;
const AUDIO_BITRATE = 160_000;

const probeSchema = z.object({
  streams: z.array(
    z.object({
      codec_type: z.string().optional(),
      codec_name: z.string().optional(),
      profile: z.string().optional(),
      pix_fmt: z.string().optional(),
      field_order: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      sample_aspect_ratio: z.string().optional(),
      avg_frame_rate: z.string().optional(),
      disposition: z.object({ attached_pic: z.number() }).partial().optional(),
      side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
    }),
  ),
  format: z.object({ duration: z.coerce.number() }),
});

export interface VideoFacts {
  /** As shown, so after turning it. */
  width: number;
  height: number;
  seconds: number;
  framesPerSecond: number;
  /** A player can show the picture and play the sound as they are. */
  playable: boolean;
}

export async function probeVideo(file: string, type: UploadMimeType): Promise<VideoFacts> {
  const { streams, format } = await probe(file, type);
  // A cover picture is stored as a video stream too.
  const videos = streams.filter(
    ({ codec_type, disposition }) => codec_type === 'video' && !disposition?.attached_pic,
  );
  const [video] = videos;
  if (!video?.width || !video.height || !(format.duration > 0)) throw new MediaRejection('damaged');
  if (video.width * video.height > MAX_SOURCE_VIDEO_PIXELS) {
    throw new MediaRejection('video_dimensions');
  }
  if (format.duration > MAX_VIDEO.seconds) throw new MediaRejection('video_too_long');

  const rotation = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0;
  const onItsSide = Math.abs(rotation) % 180 === 90;
  const stretch = ratio(video.sample_aspect_ratio?.replace(':', '/')) || 1;
  const stored = [Math.round(video.width * stretch), video.height] as const;
  const [height, width] = onItsSide ? stored : [stored[1], stored[0]];
  const framesPerSecond = ratio(video.avg_frame_rate);
  const playable =
    videos.length === 1 &&
    video.codec_name === 'h264' &&
    VIDEO_PROFILES.includes(video.profile ?? '') &&
    ['yuv420p', 'yuvj420p'].includes(video.pix_fmt ?? '') &&
    streams
      .filter(({ codec_type }) => codec_type === 'audio')
      .every(({ codec_name }) => AUDIO_CODECS.includes(codec_name ?? '')) &&
    Math.max(width, height) <= MAX_VIDEO.longSide &&
    Math.min(width, height) <= MAX_VIDEO.shortSide &&
    framesPerSecond <= MAX_VIDEO.framesPerSecond + FRAME_RATE_MARGIN;
  return { width, height, seconds: format.duration, framesPerSecond, playable };
}

/** Of a video that a player can show. */
export async function inspectVideo(
  file: string,
  { width, height, seconds }: VideoFacts,
): Promise<Inspection> {
  return {
    ...{ width, height, durationMs: Math.max(1, Math.round(seconds * 1000)) },
    thumbnail: await makeThumbnail(await stillFrom(file, seconds)),
  };
}

/** Another format around the same pictures and sound. Takes seconds. */
export async function repackVideo(file: string, type: UploadMimeType, out: string): Promise<void> {
  await runTool(
    'ffmpeg',
    [
      ...[...limitsFor(type), '-i', file, '-map', '0:V:0', '-map', '0:a:0?', '-c', 'copy'],
      ...['-map_metadata', '-1', '-movflags', '+faststart', '-f', 'mp4', out],
    ],
    { timeoutMs: 10 * MINUTE },
  );
}

/** Makes something that a player can show. This can take longer than the video itself. */
export async function convertVideo(
  file: string,
  type: UploadMimeType,
  facts: VideoFacts,
  out: string,
): Promise<void> {
  const { width, height } = fitted(facts);
  const { seconds } = facts;
  const rate = Math.min(facts.framesPerSecond || 25, MAX_VIDEO.framesPerSecond);
  // With room to spare, because the limit is a wish to the encoder and not a promise.
  const room = (MAX_MEDIA_BYTES.video * 8 * 0.9) / seconds - AUDIO_BITRATE;
  const bitrate = Math.round(Math.min(MAX_VIDEO_BITRATE, room));
  const filters = [
    'yadif=deint=interlaced',
    `scale=${width}:${height}:flags=lanczos:force_divisible_by=2`,
    'setsar=1',
    `fps=${rate}`,
    'format=yuv420p',
  ];
  await runTool(
    'ffmpeg',
    [
      ...[...limitsFor(type), '-i', file, '-map', '0:V:0', '-map', '0:a:0?'],
      ...['-vf', filters.join(','), '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high'],
      ...['-crf', '20', '-maxrate', String(bitrate), '-bufsize', String(bitrate * 2)],
      ...['-c:a', 'aac', '-b:a', String(AUDIO_BITRATE), '-ac', '2', '-ar', '48000'],
      ...['-map_metadata', '-1', '-movflags', '+faststart', '-f', 'mp4', out],
    ],
    { timeoutMs: Math.max(30 * MINUTE, 8 * seconds * 1000) },
  );
}

/** Never larger than it was. Both sides must be even. */
function fitted({ width, height }: VideoFacts) {
  const factor = Math.min(
    1,
    MAX_VIDEO.longSide / Math.max(width, height),
    MAX_VIDEO.shortSide / Math.min(width, height),
  );
  const even = (side: number) => Math.max(2, 2 * Math.floor((side * factor) / 2 + 0.01));
  return { width: even(width), height: even(height) };
}

async function probe(file: string, type: UploadMimeType): Promise<z.infer<typeof probeSchema>> {
  const output = await runTool('ffprobe', [
    ...limitsFor(type),
    ...['-show_streams', '-show_format', '-of', 'json', file],
  ]);
  const result = probeSchema.safeParse(JSON.parse(output.toString()));
  if (!result.success) throw new MediaRejection('damaged');
  return result.data;
}

/** A frame a little after the start, because many videos open with black. */
async function stillFrom(file: string, duration: number): Promise<Buffer> {
  const image = await runTool('ffmpeg', [
    ...limitsFor('video/mp4'),
    ...['-ss', Math.min(1, duration / 2).toFixed(3), '-i', file],
    ...['-map', '0:V:0', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'],
  ]);
  if (image.length === 0) throw new MediaRejection('damaged');
  return image;
}

/** ffprobe writes a rate as a fraction, such as 30000/1001. */
function ratio(value = '0/1'): number {
  const [above = 0, below = 1] = value.split('/').map(Number);
  return below === 0 ? 0 : above / below;
}
