import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { MAX_VIDEO } from '@dsignos/contracts';
import { z } from 'zod';
import { type Inspection, makeThumbnail } from './image.js';
import { MediaRejection } from './rejection.js';

const run = promisify(execFile);

const VIDEO_PROFILES = ['Constrained Baseline', 'Baseline', 'Main', 'High'];
const AUDIO_CODECS = ['aac', 'mp3'];
/** Reads this one file as MP4 and nothing else, whatever addresses or formats are hidden in it. */
const INPUT_LIMITS = ['-v', 'error', '-protocol_whitelist', 'file', '-f', 'mov'];
const TOOL_TIMEOUT = 60_000;
/** Some cameras write 60.02 frames per second. */
const FRAME_RATE_MARGIN = 0.5;

const probeSchema = z.object({
  streams: z.array(
    z.object({
      codec_type: z.string().optional(),
      codec_name: z.string().optional(),
      profile: z.string().optional(),
      pix_fmt: z.string().optional(),
      width: z.number().optional(),
      height: z.number().optional(),
      avg_frame_rate: z.string().optional(),
      disposition: z.object({ attached_pic: z.number() }).partial().optional(),
      side_data_list: z.array(z.object({ rotation: z.number().optional() })).optional(),
    }),
  ),
  format: z.object({ duration: z.coerce.number() }),
});

export async function inspectVideo(file: string): Promise<Inspection> {
  const { streams, format } = await probe(file);
  // A cover picture is stored as a video stream too.
  const videos = streams.filter(
    ({ codec_type, disposition }) => codec_type === 'video' && !disposition?.attached_pic,
  );
  const [video] = videos;
  if (!video?.width || !video.height || !(format.duration > 0)) throw new MediaRejection('damaged');

  const supported =
    videos.length === 1 &&
    video.codec_name === 'h264' &&
    VIDEO_PROFILES.includes(video.profile ?? '') &&
    ['yuv420p', 'yuvj420p'].includes(video.pix_fmt ?? '') &&
    streams
      .filter(({ codec_type }) => codec_type === 'audio')
      .every(({ codec_name }) => AUDIO_CODECS.includes(codec_name ?? ''));
  if (!supported) throw new MediaRejection('video_codec');

  const rotation = video.side_data_list?.find((data) => data.rotation !== undefined)?.rotation ?? 0;
  const onItsSide = Math.abs(rotation) % 180 === 90;
  const [width, height] = onItsSide ? [video.height, video.width] : [video.width, video.height];
  if (
    Math.max(width, height) > MAX_VIDEO.longSide ||
    Math.min(width, height) > MAX_VIDEO.shortSide
  ) {
    throw new MediaRejection('video_dimensions');
  }
  if (frameRate(video.avg_frame_rate) > MAX_VIDEO.framesPerSecond + FRAME_RATE_MARGIN) {
    throw new MediaRejection('video_frame_rate');
  }
  if (format.duration > MAX_VIDEO.seconds) throw new MediaRejection('video_too_long');

  return {
    width,
    height,
    durationMs: Math.max(1, Math.round(format.duration * 1000)),
    thumbnail: await makeThumbnail(await stillFrom(file, format.duration)),
  };
}

async function probe(file: string): Promise<z.infer<typeof probeSchema>> {
  const output = await tool('ffprobe', [
    ...INPUT_LIMITS,
    '-show_streams',
    '-show_format',
    '-of',
    'json',
    file,
  ]);
  const result = probeSchema.safeParse(JSON.parse(output.toString()));
  if (!result.success) throw new MediaRejection('damaged');
  return result.data;
}

/** A frame a little after the start, because many videos open with black. */
async function stillFrom(file: string, duration: number): Promise<Buffer> {
  const image = await tool('ffmpeg', [
    ...INPUT_LIMITS,
    '-ss',
    Math.min(1, duration / 2).toFixed(3),
    '-i',
    file,
    ...['-map', '0:V:0', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'],
  ]);
  if (image.length === 0) throw new MediaRejection('damaged');
  return image;
}

async function tool(name: 'ffmpeg' | 'ffprobe', args: string[]): Promise<Buffer> {
  try {
    const { stdout } = await run(name, args, {
      encoding: 'buffer',
      timeout: TOOL_TIMEOUT,
      killSignal: 'SIGKILL',
      maxBuffer: 32 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    // With an exit code, the tool ran and could not read the file. Otherwise the tool is missing or
    // took too long, which is not the fault of the user.
    const code = error instanceof Error && 'code' in error ? error.code : null;
    if (typeof code === 'number') throw new MediaRejection('damaged', null, { cause: error });
    const reason = typeof code === 'string' ? code : 'it took too long';
    throw new Error(`${name} did not finish: ${reason}`, { cause: error });
  }
}

/** ffprobe writes a rate as a fraction, such as 30000/1001. */
function frameRate(value = '0/1'): number {
  const [frames = 0, seconds = 1] = value.split('/').map(Number);
  return seconds === 0 ? 0 : frames / seconds;
}

/** Tells at startup that videos will fail, instead of at the first upload. */
export async function missingVideoTools(): Promise<string[]> {
  const missing: string[] = [];
  for (const name of ['ffmpeg', 'ffprobe']) {
    await run(name, ['-version']).catch(() => missing.push(name));
  }
  return missing;
}
