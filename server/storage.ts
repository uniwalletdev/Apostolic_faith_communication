import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import type { Config } from "./config.js";

// Where large files (sermon videos and rendered clips) are kept.
//  • "local": a folder on disk. On Railway, mount a Volume there; on Azure, an Azure Files share.
//  • "s3":    any S3-compatible bucket (Cloudflare R2, Backblaze B2, AWS S3, MinIO…).
// Moving between them is a copy of the files plus a change of settings (see docs/TRANSFER.md).

export interface Storage {
  driver: "local" | "s3";
  /** Saves a stream under `key`. Returns the size in bytes. */
  putStream(key: string, body: Readable, contentType: string): Promise<number>;
  putFile(key: string, localPath: string, contentType: string): Promise<number>;
  /** Size of a stored file, or null when it does not exist. */
  size(key: string): Promise<number | null>;
  /** A readable stream of the file (optionally a byte range). */
  read(key: string, range?: { start: number; end: number }): Promise<Readable>;
  readBuffer(key: string): Promise<Buffer>;
  /** A path or URL that ffmpeg can read directly (it can seek within it). */
  ffmpegInput(key: string): Promise<string>;
  /** A URL the browser can upload to directly, or null when uploads go through AFM Connect. */
  presignedUpload(key: string, contentType: string): Promise<string | null>;
  remove(key: string): Promise<void>;
}

class LocalStorage implements Storage {
  driver = "local" as const;
  constructor(private root: string) {}
  private full(key: string): string {
    const p = path.resolve(this.root, key);
    if (!p.startsWith(path.resolve(this.root) + path.sep)) throw new Error("Invalid storage key");
    return p;
  }
  async putStream(key: string, body: Readable, _contentType?: string): Promise<number> {
    const p = this.full(key);
    await mkdir(path.dirname(p), { recursive: true });
    await pipeline(body, createWriteStream(p));
    return (await stat(p)).size;
  }
  async putFile(key: string, localPath: string): Promise<number> {
    return this.putStream(key, createReadStream(localPath), "");
  }
  async size(key: string): Promise<number | null> {
    try { return (await stat(this.full(key))).size; } catch { return null; }
  }
  async read(key: string, range?: { start: number; end: number }): Promise<Readable> {
    return createReadStream(this.full(key), range);
  }
  async readBuffer(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await this.read(key)) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }
  async ffmpegInput(key: string): Promise<string> { return this.full(key); }
  async presignedUpload(): Promise<string | null> { return null; }
  async remove(key: string): Promise<void> { await rm(this.full(key), { force: true }); }
}

class S3Storage implements Storage {
  driver = "s3" as const;
  private client: S3Client;
  constructor(private bucket: string, opts: { endpoint?: string; region: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean }) {
    this.client = new S3Client({
      region: opts.region, endpoint: opts.endpoint || undefined, forcePathStyle: opts.forcePathStyle,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
    });
  }
  async putStream(key: string, body: Readable, contentType: string): Promise<number> {
    // Buffer to a temporary file first so the upload has a known length.
    const tmp = path.join(process.env.TMPDIR ?? "/tmp", `afm-up-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    await pipeline(body, createWriteStream(tmp));
    try { return await this.putFile(key, tmp, contentType); } finally { await rm(tmp, { force: true }); }
  }
  async putFile(key: string, localPath: string, contentType: string): Promise<number> {
    const size = (await stat(localPath)).size;
    await this.client.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: createReadStream(localPath), ContentType: contentType, ContentLength: size }));
    return size;
  }
  async size(key: string): Promise<number | null> {
    try { return (await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }))).ContentLength ?? null; } catch { return null; }
  }
  async read(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const out = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range: range ? `bytes=${range.start}-${range.end}` : undefined }));
    return out.Body as Readable;
  }
  async readBuffer(key: string): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const c of await this.read(key)) chunks.push(c as Buffer);
    return Buffer.concat(chunks);
  }
  async ffmpegInput(key: string): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn: 6 * 3600 });
  }
  async presignedUpload(key: string, contentType: string): Promise<string | null> {
    return getSignedUrl(this.client, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: contentType }), { expiresIn: 6 * 3600 });
  }
  async remove(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }
}

export function createStorage(cfg: Config): Storage {
  const s = cfg.storage;
  if (s.driver === "s3") {
    if (!s.s3.bucket || !s.s3.accessKeyId || !s.s3.secretAccessKey) throw new Error("S3 storage needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY");
    return new S3Storage(s.s3.bucket, s.s3);
  }
  return new LocalStorage(s.dir);
}
