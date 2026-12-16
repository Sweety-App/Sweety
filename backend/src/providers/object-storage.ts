import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../utils/errors.js';

export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const AVATAR_ALLOWED_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AvatarAllowedMimeType = (typeof AVATAR_ALLOWED_MIME_TYPES)[number];

export const AVATAR_OBJECT_KEY_PATTERN =
  /^avatars\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

export interface UploadedObjectResult {
  key: string;
  url: string;
  contentType: AvatarAllowedMimeType;
  sizeBytes: number;
}

export interface ObjectStorageAdapter {
  readonly provider: 'local' | 's3';
  putAvatarObject(input: {
    userId: string;
    body: Buffer;
    declaredMimeType?: string;
  }): Promise<UploadedObjectResult>;
  deleteObject(key: string): Promise<void>;
  getPublicUrl(key: string): string;
  readLocalObject?(
    key: string,
  ): Promise<{ body: Buffer; contentType: AvatarAllowedMimeType } | null>;
}

interface SniffedAvatar {
  ext: 'jpg' | 'png' | 'webp';
  mimeType: AvatarAllowedMimeType;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function validateAndSniffAvatar(body: Buffer, declaredMimeType?: string): SniffedAvatar {
  if (body.byteLength > AVATAR_MAX_BYTES) {
    throw new AppError(413, 'AVATAR_TOO_LARGE', 'Avatar image cannot exceed 2 MB.', {
      avatar: 'Image file size cannot exceed 2 MB.',
    });
  }

  if (body.byteLength < 16) {
    throw new AppError(400, 'INVALID_AVATAR_FORMAT', 'Avatar image file is empty or invalid.', {
      avatar: 'Choose a valid JPEG, PNG, or WebP image.',
    });
  }

  if (declaredMimeType) {
    const baseMime = declaredMimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    const allowedDeclared = new Set([
      'image/jpeg',
      'image/jpg',
      'image/png',
      'image/webp',
      'application/octet-stream',
    ]);
    if (baseMime && !allowedDeclared.has(baseMime)) {
      throw new AppError(
        400,
        'INVALID_AVATAR_FORMAT',
        'Unsupported avatar format. Upload a JPEG, PNG, or WebP image.',
        { avatar: 'Only JPEG, PNG, and WebP images are supported.' },
      );
    }
  }

  // JPEG: FF D8 FF
  if (body[0] === 0xff && body[1] === 0xd8 && body[2] === 0xff) {
    return { ext: 'jpg', mimeType: 'image/jpeg' };
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (PNG_MAGIC.every((byte, idx) => body[idx] === byte)) {
    return { ext: 'png', mimeType: 'image/png' };
  }

  // WebP: RIFF....WEBP
  if (
    body.subarray(0, 4).toString('ascii') === 'RIFF' &&
    body.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ext: 'webp', mimeType: 'image/webp' };
  }

  throw new AppError(
    400,
    'INVALID_AVATAR_FORMAT',
    'Unsupported avatar image content. Upload a JPEG, PNG, or WebP file.',
    { avatar: 'File must be a valid JPEG, PNG, or WebP image.' },
  );
}

function extToMime(key: string): AvatarAllowedMimeType {
  if (key.endsWith('.jpg')) return 'image/jpeg';
  if (key.endsWith('.webp')) return 'image/webp';
  return 'image/png';
}

export function resolveAvatarPublicUrl(
  env: Pick<
    AppEnv,
    'STORAGE_PROVIDER' | 'PUBLIC_API_BASE_URL' | 'S3_PUBLIC_BASE_URL' | 'S3_ENDPOINT' | 'S3_BUCKET'
  >,
  objectKey: string | null | undefined,
): string | null {
  if (!objectKey) return null;
  if (env.STORAGE_PROVIDER === 's3') {
    const base =
      env.S3_PUBLIC_BASE_URL?.replace(/\/+$/, '') ??
      `${env.S3_ENDPOINT!.replace(/\/+$/, '')}/${env.S3_BUCKET!}`;
    return `${base}/${objectKey}`;
  }

  const relativePath = `/api/v1/media/${objectKey}`;
  if (env.PUBLIC_API_BASE_URL) {
    return `${env.PUBLIC_API_BASE_URL.replace(/\/+$/, '')}${relativePath}`;
  }
  return relativePath;
}

export function createLocalDiskObjectStorage(env: AppEnv): ObjectStorageAdapter {
  const rootDir = path.resolve(env.LOCAL_STORAGE_DIR);

  const safeResolvePath = (key: string): string | null => {
    if (!AVATAR_OBJECT_KEY_PATTERN.test(key)) return null;
    const candidate = path.resolve(rootDir, key);
    if (!candidate.startsWith(rootDir + path.sep)) return null;
    return candidate;
  };

  return {
    provider: 'local',

    getPublicUrl(key) {
      return resolveAvatarPublicUrl(env, key) ?? `/api/v1/media/${key}`;
    },

    async putAvatarObject({ userId, body, declaredMimeType }) {
      const sniffed = validateAndSniffAvatar(body, declaredMimeType);
      const normalizedUserId = userId.toLowerCase();
      const key = `avatars/${normalizedUserId}/${crypto.randomUUID()}.${sniffed.ext}`;
      const targetPath = safeResolvePath(key);
      if (!targetPath) {
        throw new AppError(400, 'INVALID_AVATAR_TARGET', 'Invalid user ID for avatar storage.');
      }

      await fs.mkdir(path.dirname(targetPath), { recursive: true });
      await fs.writeFile(targetPath, body);

      return {
        key,
        url: this.getPublicUrl(key),
        contentType: sniffed.mimeType,
        sizeBytes: body.byteLength,
      };
    },

    async readLocalObject(key) {
      const targetPath = safeResolvePath(key);
      if (!targetPath) return null;
      try {
        const body = await fs.readFile(targetPath);
        return { body, contentType: extToMime(key) };
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          return null;
        }
        throw err;
      }
    },

    async deleteObject(key) {
      const targetPath = safeResolvePath(key);
      if (!targetPath) return;
      await fs.unlink(targetPath).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOENT') throw err;
      });
    },
  };
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function formatAmzDate(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function signS3Request(params: {
  method: 'PUT' | 'DELETE';
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  payloadHash: string;
  contentType?: string;
  now?: Date;
}): Record<string, string> {
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const headers: Record<string, string> = {
    host: params.url.host,
    'x-amz-content-sha256': params.payloadHash,
    'x-amz-date': amzDate,
  };
  if (params.contentType) {
    headers['content-type'] = params.contentType;
  }

  const signedHeaderKeys = Object.keys(headers).sort();
  const canonicalHeaders = signedHeaderKeys.map((k) => `${k}:${headers[k]}\n`).join('');
  const signedHeaders = signedHeaderKeys.join(';');

  const canonicalRequest = [
    params.method,
    params.url.pathname,
    '',
    canonicalHeaders,
    signedHeaders,
    params.payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign).toString('hex');

  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

export function createS3ObjectStorage(env: AppEnv): ObjectStorageAdapter {
  const endpoint = env.S3_ENDPOINT;
  const bucket = env.S3_BUCKET;
  const accessKeyId = env.S3_ACCESS_KEY_ID;
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY;

  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    throw new Error('S3 configuration is incomplete for STORAGE_PROVIDER=s3.');
  }

  const baseEndpoint = endpoint.replace(/\/+$/, '');

  return {
    provider: 's3',

    getPublicUrl(key) {
      return resolveAvatarPublicUrl(env, key)!;
    },

    async putAvatarObject({ userId, body, declaredMimeType }) {
      const sniffed = validateAndSniffAvatar(body, declaredMimeType);
      const key = `avatars/${userId.toLowerCase()}/${crypto.randomUUID()}.${sniffed.ext}`;
      if (!AVATAR_OBJECT_KEY_PATTERN.test(key)) {
        throw new AppError(400, 'INVALID_AVATAR_TARGET', 'Invalid user ID for avatar storage.');
      }

      const objectUrl = new URL(`${baseEndpoint}/${bucket}/${key}`);
      const headers = signS3Request({
        method: 'PUT',
        url: objectUrl,
        region: env.S3_REGION,
        accessKeyId,
        secretAccessKey,
        payloadHash: sha256Hex(body),
        contentType: sniffed.mimeType,
      });

      let response: Response;
      try {
        response = await fetch(objectUrl, {
          method: 'PUT',
          headers,
          body: new Uint8Array(body),
        });
      } catch {
        throw new AppError(503, 'AVATAR_STORAGE_FAILED', 'Unable to reach avatar object storage.');
      }

      if (!response.ok) {
        throw new AppError(502, 'AVATAR_STORAGE_FAILED', 'Object storage rejected avatar upload.');
      }

      return {
        key,
        url: this.getPublicUrl(key),
        contentType: sniffed.mimeType,
        sizeBytes: body.byteLength,
      };
    },

    async deleteObject(key) {
      if (!AVATAR_OBJECT_KEY_PATTERN.test(key)) return;
      const objectUrl = new URL(`${baseEndpoint}/${bucket}/${key}`);
      const headers = signS3Request({
        method: 'DELETE',
        url: objectUrl,
        region: env.S3_REGION,
        accessKeyId,
        secretAccessKey,
        payloadHash: sha256Hex(''),
      });

      await fetch(objectUrl, { method: 'DELETE', headers }).catch(() => {});
    },
  };
}

export function createObjectStorageAdapter(env: AppEnv): ObjectStorageAdapter {
  if (env.STORAGE_PROVIDER === 's3') {
    return createS3ObjectStorage(env);
  }
  return createLocalDiskObjectStorage(env);
}
