import { ServiceUnavailableException } from '@nestjs/common';
import { DeleteObjectCommand, GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { promises as fs } from 'fs';
import { dirname, join, resolve } from 'path';

/** Private object storage port. There is no public bucket: bytes only leave through the access-checked delivery endpoint. */
export interface ObjectStorage {
  readonly configured: boolean;
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
export const OBJECT_STORAGE = Symbol('OBJECT_STORAGE');

const SAFE_KEY = /^[a-z0-9][a-z0-9/_.-]{0,200}$/;
export const assertSafeKey = (k: string) => { if (!SAFE_KEY.test(k) || k.includes('..') || k.includes('//')) throw new Error('Unsafe storage key'); };

export class DisabledStorage implements ObjectStorage {
  readonly configured = false;
  private fail(): never { throw new ServiceUnavailableException({ code: 'STORAGE_NOT_CONFIGURED', message: 'Uploads are not available yet.' }); }
  async put(): Promise<void> { this.fail(); }
  async get(): Promise<Buffer> { return this.fail(); }
  async delete(): Promise<void> { this.fail(); }
}

/** Development only (refused in production by config validation). */
export class LocalDiskStorage implements ObjectStorage {
  readonly configured = true;
  private readonly root: string;
  constructor(root: string) { this.root = resolve(root); }
  private path(key: string) { assertSafeKey(key); const p = resolve(join(this.root, key)); if (!p.startsWith(this.root)) throw new Error('Unsafe storage key'); return p; }
  async put(key: string, data: Buffer): Promise<void> { const p = this.path(key); await fs.mkdir(dirname(p), { recursive: true }); await fs.writeFile(p, data, { mode: 0o600 }); }
  async get(key: string): Promise<Buffer> { return fs.readFile(this.path(key)); }
  async delete(key: string): Promise<void> { await fs.rm(this.path(key), { force: true }); }
}

/** S3-compatible private bucket (AWS S3, Cloudflare R2, MinIO, Wasabi…). Not exercised against a real bucket in the authoring sandbox. */
export class S3Storage implements ObjectStorage {
  readonly configured = true;
  private readonly client: S3Client;
  constructor(private readonly cfg: { endpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean }) {
    this.client = new S3Client({ region: cfg.region, endpoint: cfg.endpoint, forcePathStyle: cfg.forcePathStyle, credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } });
  }
  async put(key: string, data: Buffer, contentType: string): Promise<void> {
    assertSafeKey(key);
    await this.client.send(new PutObjectCommand({ Bucket: this.cfg.bucket, Key: key, Body: data, ContentType: contentType, ServerSideEncryption: this.cfg.endpoint ? undefined : 'AES256' }));
  }
  async get(key: string): Promise<Buffer> {
    assertSafeKey(key);
    const r = await this.client.send(new GetObjectCommand({ Bucket: this.cfg.bucket, Key: key }));
    return Buffer.from(await r.Body!.transformToByteArray());
  }
  async delete(key: string): Promise<void> { assertSafeKey(key); await this.client.send(new DeleteObjectCommand({ Bucket: this.cfg.bucket, Key: key })); }
}

/** In-memory, for tests. */
export class MemoryStorage implements ObjectStorage {
  readonly configured = true;
  readonly objects = new Map<string, { data: Buffer; contentType: string }>();
  async put(key: string, data: Buffer, contentType: string) { assertSafeKey(key); this.objects.set(key, { data, contentType }); }
  async get(key: string) { const o = this.objects.get(key); if (!o) throw new Error('missing'); return o.data; }
  async delete(key: string) { this.objects.delete(key); }
}
