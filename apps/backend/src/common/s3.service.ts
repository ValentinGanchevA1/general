import { Injectable } from '@nestjs/common';
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  DeleteObjectsCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { randomUUID } from 'crypto';

const USER_OBJECT_PREFIXES = ['avatars', 'photos', 'listings', 'verifications', 'stories'] as const;
const MEDIA_READ_URL_TTL_SECONDS = 60 * 60;

@Injectable()
export class S3Service {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly region: string;

  constructor() {
    this.region = process.env.AWS_REGION ?? 'eu-north-1';
    this.bucket = process.env.AWS_S3_BUCKET ?? '';
    this.client = new S3Client({ region: this.region });
  }

  async avatarPresignedUrl(
    userId: string,
    contentType: string,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    return this.presign('avatars', userId, contentType);
  }

  async photoPresignedUrl(
    userId: string,
    contentType: string,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    return this.presign('photos', userId, contentType);
  }

  async listingPresignedUrl(
    userId: string,
    contentType: string,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    return this.presign('listings', userId, contentType);
  }

  async storyPresignedUrl(
    userId: string,
    contentType: string,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    return this.presignStory(userId, contentType);
  }

  async storyObjectMetadata(
    userId: string,
    publicUrl: string,
  ): Promise<{
    key: string;
    contentLength: number;
    contentType: string | null;
  } | null> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');

    let url: URL;
    try {
      url = new URL(publicUrl);
    } catch {
      return null;
    }

    const expectedHost = `${this.bucket}.s3.${this.region}.amazonaws.com`;
    const key = url.pathname.replace(/^\//, '');
    if (
      url.protocol !== 'https:' ||
      url.hostname !== expectedHost ||
      !key.startsWith(`stories/${userId}/`)
    ) {
      return null;
    }

    const result = await this.client.send(
      new HeadObjectCommand({
        Bucket: this.bucket,
        Key: key,
      }),
    );
    return {
      key,
      contentLength: result.ContentLength ?? 0,
      contentType: result.ContentType ?? null,
    };
  }

  /**
   * Upload story media buffer directly to S3 (no presigned client PUT).
   * Same path as uploadPhotoBuffer — avoids RN local-uri / binary-PUT failures
   * on Android (fetch(content://) → "Network request failed").
   */
  async uploadStoryBuffer(
    userId: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');
    const EXT_MAP: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/heic': 'heic',
      'video/mp4': 'mp4',
      'video/quicktime': 'mov',
    };
    const ext = EXT_MAP[contentType];
    if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
    const key = `stories/${userId}/${randomUUID()}.${ext}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`;
  }

  /** Only a canonical story object belonging to the persisted author is eligible. */
  assertStoryCleanupConfigured(): void {
    if (!this.bucket || !this.region) throw new Error('Story cleanup storage is not configured');
  }

  storyCleanupKey(userId: string, publicUrl: string): string | null {
    this.assertStoryCleanupConfigured();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return null;
    try {
      const url = new URL(publicUrl);
      const host = `${this.bucket}.s3.${this.region}.amazonaws.com`;
      const prefix = `stories/${userId}/`;
      const key = url.pathname.slice(1);
      if (!key.startsWith(prefix) ||
          !/^[a-zA-Z0-9_-]+\.(jpg|png|webp|heic|mp4|mov)$/.test(key.slice(prefix.length)) ||
          publicUrl !== `https://${host}/${key}`) return null;
      return key;
    } catch { return null; }
  }

  async deleteObjectsByKeys(keys: string[]): Promise<number> {
    if (keys.length === 0) return 0;
    if (!this.bucket) throw new Error('Story cleanup storage is not configured');
    const uniqueKeys = [...new Set(keys)];
    let deleted = 0;
    for (let i = 0; i < uniqueKeys.length; i += 1000) {
      const batch = uniqueKeys.slice(i, i + 1000);
      try {
        const result = await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: batch.map((Key) => ({ Key })), Quiet: true },
          }),
        );
        // Quiet mode reports unsuccessful keys in Errors. A partial response
        // is not full success. The caller needs a durable retry intent.
        if (result.Errors?.length) throw new Error('Partial deletion');
      } catch {
        // Provider errors can contain private object keys or request details.
        throw new Error('Story cleanup storage deletion failed');
      }
      deleted += batch.length;
    }
    return deleted;
  }

  async uploadVerificationBuffer(
    userId: string,
    kind: 'selfie' | 'id-front' | 'id-back',
    buffer: Buffer,
    contentType: string,
  ): Promise<string> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');
    const EXT_MAP: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/heic': 'heic',
    };
    const ext = EXT_MAP[contentType] ?? 'jpg';
    const key = `verifications/${userId}/${kind}-${randomUUID()}.${ext}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    return key;
  }

  /**
   * Return a short-lived read URL for app media stored in this private bucket.
   * External media URLs are preserved; canonical bucket URLs are signed only
   * for display-media prefixes. Verification objects are deliberately excluded.
   */
  async mediaReadUrl(mediaUrl: string, expectedOwnerId: string): Promise<string> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');

    let url: URL;
    try {
      url = new URL(mediaUrl);
    } catch {
      throw new Error('Invalid media URL');
    }

    const expectedHost = `${this.bucket}.s3.${this.region}.amazonaws.com`;
    if (url.hostname !== expectedHost) {
      return mediaUrl;
    }
    if (url.protocol !== 'https:') {
      throw new Error('S3 media URLs must use HTTPS');
    }

    const key = url.pathname.replace(/^\//, '');
    const parts = key.split('/');
    const allowedPrefixes = new Set(['avatars', 'photos', 'listings', 'stories']);
    if (
      !allowedPrefixes.has(parts[0] ?? '') ||
      parts[1] !== expectedOwnerId ||
      !parts[2] ||
      parts.length !== 3 ||
      parts.some((part) => !part || part === '.' || part === '..')
    ) {
      throw new Error('S3 object is not eligible for media delivery');
    }

    const command = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    return getSignedUrl(this.client, command, { expiresIn: MEDIA_READ_URL_TTL_SECONDS });
  }

  async verificationReadUrl(key: string): Promise<string> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');
    const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: key });
    return getSignedUrl(this.client, cmd, { expiresIn: 300 });
  }

  async uploadPhotoBuffer(
    userId: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string> {
    return this.uploadImageBuffer('photos', userId, buffer, contentType);
  }

  async uploadListingImageBuffer(
    userId: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string> {
    return this.uploadImageBuffer('listings', userId, buffer, contentType);
  }

  private async uploadImageBuffer(
    prefix: string,
    userId: string,
    buffer: Buffer,
    contentType: string,
  ): Promise<string> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');
    const EXT_MAP: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/heic': 'heic',
    };
    const ext = EXT_MAP[contentType] ?? 'jpg';
    const key = `${prefix}/${userId}/${randomUUID()}.${ext}`;
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: contentType,
      }),
    );
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`;
  }

  async deleteUserObjects(userId: string): Promise<number> {
    if (!this.bucket) throw new Error('Account cleanup storage is not configured');
    let deleted = 0;
    for (const prefix of USER_OBJECT_PREFIXES) {
      let continuationToken: string | undefined;
      do {
        const listed = await this.client.send(
          new ListObjectsV2Command({
            Bucket: this.bucket,
            Prefix: `${prefix}/${userId}/`,
            ContinuationToken: continuationToken,
          }),
        );
        const objects = (listed.Contents ?? [])
          .map((o) => o.Key)
          .filter((k): k is string => Boolean(k));
        if (objects.length > 0) {
          const result = await this.client.send(
            new DeleteObjectsCommand({
              Bucket: this.bucket,
              Delete: { Objects: objects.map((Key) => ({ Key })), Quiet: true },
            }),
          );
          if (result.Errors?.length) throw new Error('Account cleanup storage returned partial errors');
          deleted += objects.length;
        }
        continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
      } while (continuationToken);
    }
    return deleted;
  }

  private async presign(
    prefix: string,
    userId: string,
    contentType: string,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');

    const EXT_MAP: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/heic': 'heic',
    };
    const ext = EXT_MAP[contentType];
    if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
    const key = `${prefix}/${userId}/${randomUUID()}.${ext}`;

    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(this.client, cmd, { expiresIn: 300 });
    const publicUrl = `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`;

    return { uploadUrl, publicUrl };
  }

  private async presignStory(
    userId: string,
    contentType: string,
  ): Promise<{ uploadUrl: string; publicUrl: string }> {
    if (!this.bucket) throw new Error('AWS_S3_BUCKET not configured');

    const EXT_MAP: Record<string, string> = {
      'image/jpeg': 'jpg',
      'image/png': 'png',
      'image/webp': 'webp',
      'image/heic': 'heic',
      'video/mp4': 'mp4',
      'video/quicktime': 'mov',
    };
    const ext = EXT_MAP[contentType];
    if (!ext) throw new Error(`Unsupported content type: ${contentType}`);
    const key = `stories/${userId}/${randomUUID()}.${ext}`;

    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const uploadUrl = await getSignedUrl(this.client, cmd, { expiresIn: 300 });
    const publicUrl = `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`;

    return { uploadUrl, publicUrl };
  }
}
