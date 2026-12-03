import { S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

import { S3Service } from './s3.service';

jest.mock('@aws-sdk/client-s3', () => ({
  S3Client: jest.fn().mockImplementation(() => ({ send: jest.fn() })),
  PutObjectCommand: jest.fn().mockImplementation((input) => ({ input })),
  GetObjectCommand: jest.fn().mockImplementation((input) => ({ input })),
  HeadObjectCommand: jest.fn().mockImplementation((input) => ({ input })),
  ListObjectVersionsCommand: jest.fn().mockImplementation((input) => ({ input })),
  DeleteObjectsCommand: jest.fn().mockImplementation((input) => ({ input })),
}));

jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn(),
}));

describe('S3Service mediaReadUrl', () => {
  const bucket = 'g88-uploads-dev';
  const region = 'eu-north-1';
  const ownerId = '11111111-1111-4111-8111-111111111111';
  const baseUrl = `https://${bucket}.s3.${region}.amazonaws.com`;
  const originalBucket = process.env.AWS_S3_BUCKET;
  const originalRegion = process.env.AWS_REGION;

  beforeEach(() => {
    process.env.AWS_S3_BUCKET = bucket;
    process.env.AWS_REGION = region;
    jest.clearAllMocks();
    jest.mocked(getSignedUrl).mockResolvedValue('https://signed.example/read');
  });

  afterEach(() => {
    if (originalBucket === undefined) delete process.env.AWS_S3_BUCKET;
    else process.env.AWS_S3_BUCKET = originalBucket;
    if (originalRegion === undefined) delete process.env.AWS_REGION;
    else process.env.AWS_REGION = originalRegion;
  });

  it('signs canonical photo media with a bounded one-hour read URL', async () => {
    const service = new S3Service();

    await expect(service.mediaReadUrl(`${baseUrl}/photos/${ownerId}/photo.jpg`, ownerId)).resolves.toBe(
      'https://signed.example/read',
    );

    const [client, command, options] = jest.mocked(getSignedUrl).mock.calls[0] ?? [];
    expect(client).toBeDefined();
    expect(command).toEqual({
      input: { Bucket: bucket, Key: `photos/${ownerId}/photo.jpg` },
    });
    expect(options).toEqual({ expiresIn: 60 * 60 });
  });

  it('preserves external media URLs without signing them', async () => {
    const service = new S3Service();
    const external = 'https://images.example.com/avatar.jpg';

    await expect(service.mediaReadUrl(external, ownerId)).resolves.toBe(external);
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it('refuses to sign verification objects', async () => {
    const service = new S3Service();

    await expect(
      service.mediaReadUrl(`${baseUrl}/verifications/${ownerId}/id-front.jpg`, ownerId),
    ).rejects.toThrow('not eligible');
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it('refuses canonical media objects owned by a different user', async () => {
    const service = new S3Service();

    await expect(
      service.mediaReadUrl(
        `${baseUrl}/photos/22222222-2222-4222-8222-222222222222/photo.jpg`,
        ownerId,
      ),
    ).rejects.toThrow('not eligible');
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it('refuses malformed canonical object paths', async () => {
    const service = new S3Service();

    await expect(service.mediaReadUrl(`${baseUrl}/photos/${ownerId}`, ownerId)).rejects.toThrow(
      'not eligible',
    );
    expect(getSignedUrl).not.toHaveBeenCalled();
  });

  it('fails cleanup on a partial batch delete so the remaining objects are retried', async () => {
    const service = new S3Service();
    const client = jest.mocked(S3Client).mock.results[0]?.value as { send: jest.Mock } | undefined;
    if (!client) throw new Error('Expected the mocked S3 client to be constructed');
    const key = `avatars/${ownerId}/avatar.jpg`;
    const signal = new AbortController().signal;
    client.send
      .mockResolvedValueOnce({ Versions: [{ Key: key, VersionId: 'v1' }] })
      .mockResolvedValueOnce({ Errors: [{ Key: key, Code: 'AccessDenied' }] });
    await expect(service.deleteUserObjects(ownerId, signal)).rejects.toThrow('Object cleanup incomplete');
    expect(client.send).toHaveBeenNthCalledWith(2, {
      input: { Bucket: bucket, Delete: { Objects: [{ Key: key, VersionId: 'v1' }], Quiet: true } },
    }, { abortSignal: signal });

    client.send.mockClear().mockResolvedValue({})
      .mockResolvedValueOnce({ Versions: [{ Key: key, VersionId: 'v1' }] });
    await expect(service.deleteUserObjects(ownerId, signal)).resolves.toBe(1);
    expect(client.send).toHaveBeenNthCalledWith(2, {
      input: { Bucket: bucket, Delete: { Objects: [{ Key: key, VersionId: 'v1' }], Quiet: true } },
    }, { abortSignal: signal });
  });

  it('paginates through versions and markers, then confirms an idempotent retry', async () => {
    const service = new S3Service();
    const { send } = jest.mocked(S3Client).mock.results[0]!.value as { send: jest.Mock };
    const key = `avatars/${ownerId}/avatar.jpg`;
    const signal = new AbortController().signal;
    send.mockResolvedValue({})
      .mockResolvedValueOnce({
        Versions: [{ Key: key, VersionId: 'v1' }],
        IsTruncated: true, NextKeyMarker: key, NextVersionIdMarker: 'v1',
      })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ DeleteMarkers: [{ Key: key, VersionId: 'null' }] });
    await expect(service.deleteUserObjects(ownerId, signal)).resolves.toBe(2);
    expect(send.mock.calls[2]![0].input).toMatchObject({ KeyMarker: key, VersionIdMarker: 'v1' });
    expect(send.mock.calls[3]![0].input.Delete.Objects).toEqual([{ Key: key, VersionId: 'null' }]);
    send.mockClear();
    await expect(service.deleteUserObjects(ownerId, signal)).resolves.toBe(0);
    expect(send.mock.calls.map(([command]) => command.input.Prefix)).toEqual(
      ['avatars', 'photos', 'listings', 'verifications', 'stories'].map(prefix => `${prefix}/${ownerId}/`),
    );
  });

  it('checks the pinned bucket before I/O and sends the expected owner on each request', async () => {
    const service = new S3Service();
    const { send } = jest.mocked(S3Client).mock.results[0]!.value as { send: jest.Mock };
    const signal = new AbortController().signal;
    const target = { bucket, expectedBucketOwner: '123456789012' };
    await expect(service.deleteUserObjects(ownerId, signal, { ...target, bucket: 'other-fixture' }))
      .rejects.toThrow('Object cleanup storage target changed');
    expect(send).not.toHaveBeenCalled();

    const Key = `avatars/${ownerId}/avatar.jpg`;
    send.mockResolvedValue({}).mockResolvedValueOnce({ Versions: [{ Key, VersionId: 'v1' }] });
    await expect(service.deleteUserObjects(ownerId, signal, target)).resolves.toBe(1);
    expect(send.mock.calls.length).toBeGreaterThan(2);
    for (const [command] of send.mock.calls) {
      expect(command.input).toMatchObject({ Bucket: bucket, ExpectedBucketOwner: target.expectedBucketOwner });
    }
  });

  it('rejects a provider listing outside the exact owner prefix before deleting', async () => {
    const service = new S3Service();
    const { send } = jest.mocked(S3Client).mock.results[0]!.value as { send: jest.Mock };
    send.mockResolvedValueOnce({
      Versions: [{ Key: `avatars/${ownerId}-other/a.jpg`, VersionId: 'v1' }],
    });
    await expect(service.deleteUserObjects(ownerId)).rejects.toThrow('Invalid object cleanup listing');
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('catches a version written behind the cursor before the verification sweep', async () => {
    const service = new S3Service();
    const { send } = jest.mocked(S3Client).mock.results[0]!.value as { send: jest.Mock };
    const key = `avatars/${ownerId}/avatar.jpg`;
    const versions = new Set(['initial']);
    send.mockImplementation(async ({ input }) => {
      if (input.Prefix === `avatars/${ownerId}/`) {
        return { Versions: [...versions].map(VersionId => ({ Key: key, VersionId })) };
      }
      if (input.Delete) {
        for (const { VersionId } of input.Delete.Objects) {
          versions.delete(VersionId);
          if (VersionId === 'initial') versions.add('late');
        }
      }
      return {};
    });
    await expect(service.deleteUserObjects(ownerId)).resolves.toBe(2);
    expect(versions.size).toBe(0);
  });

});
