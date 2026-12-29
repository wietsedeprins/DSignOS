import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  NotFound,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, type OnApplicationShutdown } from '@nestjs/common';
import type { InfrastructureEnv } from './env.js';
import { INFRASTRUCTURE_ENV, OBJECT_STORAGE } from './tokens.js';

const MINUTE = 60_000;
const UPLOAD_URL_TTL = 15 * MINUTE;
const DOWNLOAD_URL_PERIOD = 15 * MINUTE;
/** A stalled connection must not keep a worker busy forever. */
const TRANSFER_TIMEOUT = 15 * MINUTE;

export type MediaFileKind = 'original' | 'thumbnail';

export interface MediaRef {
  tenantId: string;
  assetId: string;
}

/**
 * The address where a browser delivers a file. Nothing is ever served from here: the upload address
 * stays valid for a while, so what lies here can change after it was checked. Production storage can
 * expire everything under `uploads/` after two days, as a safety net.
 */
export const uploadKey = ({ tenantId, assetId }: MediaRef): string =>
  `uploads/${tenantId}/${assetId}`;

/** Where the worker puts files that it has checked. Only the worker writes here. */
export const mediaKey = ({ tenantId, assetId }: MediaRef, kind: MediaFileKind): string =>
  `media/${tenantId}/${assetId}/${kind}`;

/** A new place for every picture, because browsers may keep what they got from an address. */
export const screenshotKey = (tenantId: string, playerId: string, commandId: string): string =>
  `screenshots/${tenantId}/${playerId}/${commandId}.jpg`;

export interface SignedUpload {
  url: string;
  headers: Record<string, string>;
  expiresAt: Date;
}

/** Media files in S3-compatible storage. The bucket is private: outsiders need a signed address. */
@Injectable()
export class MediaStorage implements OnApplicationShutdown {
  private readonly bucket: string;
  private readonly publicClient: S3Client;

  constructor(
    @Inject(INFRASTRUCTURE_ENV) env: InfrastructureEnv,
    @Inject(OBJECT_STORAGE) private readonly client: S3Client,
  ) {
    this.bucket = env.S3_BUCKET;
    // Only signs. The host is part of the signature, so it must be the one that browsers use.
    this.publicClient = new S3Client({
      endpoint: env.S3_PUBLIC_ENDPOINT ?? env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY },
      // Otherwise the address holds the checksum of an empty file, and storage refuses the real one.
      requestChecksumCalculation: 'WHEN_REQUIRED',
    });
  }

  /** Storage itself refuses a file with another size or type than the ones signed here. */
  async signUpload(ref: MediaRef, mimeType: string, sizeBytes: number): Promise<SignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: uploadKey(ref),
      ContentType: mimeType,
      ContentLength: sizeBytes,
    });
    const expiresAt = new Date(Date.now() + UPLOAD_URL_TTL);
    const url = await getSignedUrl(this.publicClient, command, {
      expiresIn: UPLOAD_URL_TTL / 1000,
      signableHeaders: new Set(['host', 'content-type', 'content-length']),
    });
    // Browsers fill in Content-Length themselves and do not let a script do it.
    return { url, headers: { 'Content-Type': mimeType }, expiresAt };
  }

  /**
   * Works for 15 to 30 minutes. The address stays the same within a quarter of an hour, so that a
   * browser that asks again can use its cache.
   */
  async signDownload(key: string, options: { saveAs?: string } = {}): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseCacheControl: 'private, max-age=1800',
      ...(options.saveAs !== undefined && {
        ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeFileName(options.saveAs)}`,
      }),
    });
    return getSignedUrl(this.publicClient, command, {
      signingDate: new Date(Math.floor(Date.now() / DOWNLOAD_URL_PERIOD) * DOWNLOAD_URL_PERIOD),
      expiresIn: (2 * DOWNLOAD_URL_PERIOD) / 1000,
    });
  }

  /** The size of an object, or null when it does not exist. */
  async sizeOf(key: string): Promise<number | null> {
    try {
      const head = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return head.ContentLength ?? null;
    } catch (error) {
      if (error instanceof NotFound) return null;
      throw error;
    }
  }

  async download(key: string, file: string): Promise<void> {
    const signal = AbortSignal.timeout(TRANSFER_TIMEOUT);
    const { Body } = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      { abortSignal: signal },
    );
    await pipeline(Body as Readable, createWriteStream(file), { signal });
  }

  async uploadFile(key: string, file: string, mimeType: string): Promise<void> {
    const { size } = await stat(file);
    await this.put(key, createReadStream(file), size, mimeType);
  }

  async uploadBytes(key: string, bytes: Buffer, mimeType: string): Promise<void> {
    await this.put(key, bytes, bytes.length, mimeType);
  }

  /** Also succeeds when the object does not exist, so it can be repeated. */
  async delete(...keys: string[]): Promise<void> {
    await Promise.all(
      keys.map((Key) => this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key }))),
    );
  }

  onApplicationShutdown(): void {
    this.publicClient.destroy();
  }

  private async put(
    key: string,
    body: Readable | Buffer,
    size: number,
    mimeType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: body,
        ContentLength: size,
        ContentType: mimeType,
      }),
      { abortSignal: AbortSignal.timeout(TRANSFER_TIMEOUT) },
    );
  }
}

/** Percent-encodes for a header, including the characters that encodeURIComponent leaves alone. */
function encodeFileName(name: string): string {
  return encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}
