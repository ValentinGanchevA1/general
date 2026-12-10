import { S3Service } from './s3.service';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const KEY = `stories/${OWNER}/clip.mp4`;
const HOST = 'fixture-bucket.s3.eu-north-1.amazonaws.com';
const URL = `https://${HOST}/${KEY}`;

describe('S3 story cleanup (mock provider, no network)', () => {
  const priorBucket = process.env.AWS_S3_BUCKET;
  const priorRegion = process.env.AWS_REGION;
  let service: S3Service;
  let send: jest.Mock;

  beforeEach(() => {
    process.env.AWS_S3_BUCKET = 'fixture-bucket';
    process.env.AWS_REGION = 'eu-north-1';
    service = new S3Service();
    send = jest.fn().mockResolvedValue({});
    (service as unknown as { client: { send: jest.Mock } }).client = { send };
  });

  afterEach(() => {
    if (priorBucket === undefined) delete process.env.AWS_S3_BUCKET;
    else process.env.AWS_S3_BUCKET = priorBucket;
    if (priorRegion === undefined) delete process.env.AWS_REGION;
    else process.env.AWS_REGION = priorRegion;
  });

  it('accepts a canonical author-owned story key without provider I/O', () => {
    expect(service.storyCleanupKey(OWNER, URL)).toBe(KEY);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    URL.replace(HOST, 'other.invalid'),
    URL.replace(OWNER, OTHER),
    URL.replace('https:', 'http:'),
    URL.replace(HOST, HOST + ':444'),
    URL.replace('https://', 'https://synthetic@'),
    URL + '?signature=synthetic',
    URL + '#fragment',
    URL.replace('clip.mp4', 'nested/clip.mp4'),
    URL.replace('clip.mp4', '%63lip.mp4'),
    URL.replace('clip.mp4', 'other/../clip.mp4'),
    URL.replace('stories/', 'photos/'),
  ])('rejects non-canonical or foreign media %s', invalid => {
    expect(service.storyCleanupKey(OWNER, invalid)).toBeNull();
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects partial deletion without exposing provider error details', async () => {
    send.mockResolvedValueOnce({ Errors: [{ Key: KEY, Code: 'AccessDenied', Message: 'synthetic-private-marker' }] });
    await expect(service.deleteObjectsByKeys([KEY])).rejects.toThrow(/^Story cleanup storage deletion failed$/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('redacts provider transport failure without retrying within the call', async () => {
    send.mockRejectedValueOnce(new Error('synthetic-private-marker'));
    await expect(service.deleteObjectsByKeys([KEY])).rejects.toThrow(/^Story cleanup storage deletion failed$/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('rejects nonempty deletion when the bucket is absent', async () => {
    delete process.env.AWS_S3_BUCKET;
    const unconfigured = new S3Service();
    (unconfigured as unknown as { client: { send: jest.Mock } }).client = { send };
    await expect(unconfigured.deleteObjectsByKeys([KEY])).rejects.toThrow('not configured');
    expect(send).not.toHaveBeenCalled();
  });

  it('treats empty work as a no-op', async () => {
    await expect(service.deleteObjectsByKeys([])).resolves.toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('deduplicates keys and respects the 1000-object limit', async () => {
    const keys = Array.from({ length: 1001 }, (_, i) => `stories/${OWNER}/${i}.mp4`);
    await expect(service.deleteObjectsByKeys([...keys, keys[0]])).resolves.toBe(1001);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0][0].input.Delete.Objects).toHaveLength(1000);
    expect(send.mock.calls[1][0].input.Delete.Objects).toHaveLength(1);
  });

  it('rejects a later failed batch instead of returning partial success', async () => {
    const keys = Array.from({ length: 1001 }, (_, i) => `stories/${OWNER}/${i}.mp4`);
    send.mockResolvedValueOnce({}).mockResolvedValueOnce({ Errors: [{ Code: 'AccessDenied' }] });
    await expect(service.deleteObjectsByKeys(keys)).rejects.toThrow('Story cleanup storage deletion failed');
    expect(send).toHaveBeenCalledTimes(2);
  });
});
