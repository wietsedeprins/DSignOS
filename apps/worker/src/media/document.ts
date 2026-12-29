import { openAsBlob } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { extensionOf, MAX_DOCUMENT_PAGES, type UploadMimeType } from '@dsignos/contracts';
import sharp from 'sharp';
import { orDamaged } from './image.js';
import { MediaRejection } from './rejection.js';
import { runTool } from './tools.js';

export const DOCUMENT_CONVERTER = Symbol('DOCUMENT_CONVERTER');

/** Turns Word, Excel, PowerPoint and the like into PDF. */
export interface DocumentConverter {
  toPdf(file: string, type: UploadMimeType, out: string): Promise<void>;
}

export class NoDocumentConverter implements DocumentConverter {
  toPdf(): Promise<void> {
    return Promise.reject(new MediaRejection('documents_off'));
  }
}

const OFFICE_TIMEOUT = 3 * 60_000;
const MAX_PDF_BYTES = 200 * 1024 * 1024;

/**
 * LibreOffice in a container of its own (Gotenberg). It has no secrets and no way to other machines,
 * because a document can ask for files and addresses.
 */
export class Gotenberg implements DocumentConverter {
  constructor(private readonly address: string) {}

  async toPdf(file: string, type: UploadMimeType, out: string): Promise<void> {
    const form = new FormData();
    form.append('files', await openAsBlob(file), `document.${extensionOf(type)}`);
    // Each sheet on one page, or a price list would be cut in pieces.
    if (/excel|spreadsheet/.test(type)) form.append('singlePageSheets', 'true');
    const response = await fetch(new URL('/forms/libreoffice/convert', this.address), {
      ...{ method: 'POST', body: form, redirect: 'error' },
      signal: AbortSignal.timeout(OFFICE_TIMEOUT),
    });
    if (response.status === 400) {
      const reason = await response.text();
      throw new MediaRejection(/password/i.test(reason) ? 'document_locked' : 'damaged');
    }
    if (!response.ok) throw new Error(`The document converter answered ${response.status}`);
    const pdf = Buffer.from(await response.arrayBuffer());
    if (pdf.length > MAX_PDF_BYTES) throw new MediaRejection('too_large');
    await writeFile(out, pdf);
  }
}

/** Full HD, whichever way the page stands. */
const PAGE_SIDE = 1920;

/**
 * Draws every page as an image, and gives back the files. `idOf` names the media that a page becomes:
 * it goes into the file, because two pages that look the same are still two files.
 */
export async function drawPages(
  pdf: string,
  directory: string,
  idOf: (page: number) => string,
): Promise<string[]> {
  const count = await countPages(pdf);
  const files: string[] = [];
  for (let page = 1; page <= count; page++) {
    const prefix = path.join(directory, `drawn-${page}`);
    await runTool('pdftoppm', [
      ...['-f', String(page), '-l', String(page), '-singlefile', '-png'],
      ...['-scale-to', String(PAGE_SIDE), pdf, prefix],
    ]);
    const out = path.join(directory, `page-${page}.webp`);
    await orDamaged(
      sharp(`${prefix}.png`)
        .withExif({ IFD0: { ImageDescription: idOf(page) } })
        .webp({ quality: 92, smartSubsample: true })
        .toFile(out),
    );
    files.push(out);
  }
  return files;
}

async function countPages(pdf: string): Promise<number> {
  const facts = await runTool('pdfinfo', [pdf], {
    onError: (message) =>
      new MediaRejection(/password/i.test(message) ? 'document_locked' : 'damaged'),
  });
  const count = Number(/^Pages:\s+(\d+)$/m.exec(facts.toString())?.[1] ?? 0);
  if (count === 0) throw new MediaRejection('damaged');
  if (count > MAX_DOCUMENT_PAGES) throw new MediaRejection('too_many_pages');
  return count;
}
