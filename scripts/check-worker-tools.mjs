// Converts a video, a drawing and a document with the programs that are really in the worker image,
// and with the document converter next to it. Runs inside the worker:
//   docker compose … exec -T worker node --input-type=module < scripts/check-worker-tools.mjs
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const media = (name) => import(path.join(process.cwd(), 'dist/media', `${name}.js`));
const [video, image, { Gotenberg, drawPages }] = await Promise.all([
  ...[media('video'), media('image'), media('document')],
]);
const directory = await mkdtemp(path.join(os.tmpdir(), 'tools-'));
const file = (name) => path.join(directory, name);

try {
  const source = 'testsrc=duration=1:size=640x360:rate=25';
  const encoder = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuv420p'];
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', source, ...encoder, file('a.webm')]);
  const before = await video.probeVideo(file('a.webm'), 'video/webm');
  await video.convertVideo(file('a.webm'), 'video/webm', before, file('a.mp4'));
  const after = await video.probeVideo(file('a.mp4'), 'video/mp4');
  const { thumbnail } = await video.inspectVideo(file('a.mp4'), after);
  if (!after.playable || !thumbnail) throw new Error('The converted video cannot be played');
  console.log(`ok    webm to mp4, ${after.width} x ${after.height}`);

  const drawing =
    '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"><text y="50">Dag</text></svg>';
  await writeFile(file('a.svg'), drawing);
  await image.convertImage(file('a.svg'), 'image/svg+xml', file('svg.webp'));
  console.log('ok    svg to webp');

  // LibreOffice looks at the contents, and Word has always opened RTF.
  await writeFile(file('a.doc'), '{\\rtf1\\ansi Eerste blad\\page Tweede blad}');
  const converter = new Gotenberg(process.env.DOCUMENT_CONVERTER_URL);
  await converter.toPdf(file('a.doc'), 'application/msword', file('a.pdf'));
  const pages = await drawPages(file('a.pdf'), directory, (page) => `page-${page}`);
  if (pages.length !== 2) throw new Error(`The document has ${pages.length} pages`);
  console.log('ok    document to 2 pages');
} finally {
  await rm(directory, { recursive: true, force: true });
}
