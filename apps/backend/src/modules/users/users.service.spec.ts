import { SessionRevocationNotifier } from '../auth/session-revocation-notifier';
// apps/backend/src/modules/users/users.service.spec.ts
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';

import { UsersService } from './users.service';
import { PresenceService } from '../presence/presence.service';
import { MessagingService } from '../messaging/messaging.service';
import { BlocksService } from '../blocks/blocks.service';
import { S3Service } from '../../common/s3.service';

const USER = '11111111-1111-1111-1111-111111111111';
const PHOTO_A = 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
const PHOTO_B = 'bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb';

describe('UsersService — gallery photos', () => {
  let service: UsersService;
  let query: jest.Mock;

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([]);
    const mod = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: PresenceService, useValue: {} },
        { provide: MessagingService, useValue: {} },
        { provide: S3Service, useValue: {} },
        { provide: BlocksService, useValue: {} },
      ],
    }).compile();
    service = mod.get(UsersService);
  });

  it('addPhoto appends and sets the first photo as the avatar', async () => {
    query
      .mockResolvedValueOnce([{ c: 0 }]) // count
      .mockResolvedValueOnce([]) // INSERT
      .mockResolvedValueOnce([]) // syncAvatar SELECT first url
      .mockResolvedValueOnce([]) // syncAvatar UPDATE avatar
      .mockResolvedValueOnce([{ id: PHOTO_A, url: 'https://cdn/a.jpg', position: 0, created_at: new Date().toISOString() }]); // listPhotos

    const res = await service.addPhoto(USER, 'https://cdn/a.jpg');
    expect(res).toHaveLength(1);
    const avatarUpdate = query.mock.calls.find((c) => /SET avatar_url = \$1/.test(c[0]));
    expect(avatarUpdate).toBeDefined();
  });

  it('addPhoto still resyncs avatar for a non-first photo (syncAvatar always runs)', async () => {
    query
      .mockResolvedValueOnce([{ c: 2 }]) // count
      .mockResolvedValueOnce([]) // INSERT
      .mockResolvedValueOnce([{ url: 'https://cdn/a.jpg' }]) // syncAvatar SELECT
      .mockResolvedValueOnce([]) // syncAvatar UPDATE
      .mockResolvedValueOnce([]); // listPhotos
    await service.addPhoto(USER, 'https://cdn/c.jpg');
    const avatarUpdate = query.mock.calls.find((c) => /SET avatar_url = \$1/.test(c[0]));
    expect(avatarUpdate).toBeDefined();
  });

  it('addPhoto rejects past the cap of 6', async () => {
    query.mockResolvedValueOnce([{ c: 6 }]);
    await expect(service.addPhoto(USER, 'https://cdn/x.jpg')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // No INSERT should have run.
    expect(query.mock.calls.some((c) => /INSERT INTO user_photos/.test(c[0]))).toBe(false);
  });

  it("deletePhoto is a no-op delete when the photo is not the user's", async () => {
    query
      .mockResolvedValueOnce([]) // DELETE (0 rows)
      .mockResolvedValueOnce([]) // syncAvatar SELECT
      .mockResolvedValueOnce([]) // syncAvatar UPDATE
      .mockResolvedValueOnce([]); // listPhotos
    const res = await service.deletePhoto(USER, PHOTO_A);
    expect(res).toEqual([]);
  });

  it('deletePhoto resyncs the avatar after a successful delete', async () => {
    query
      .mockResolvedValueOnce([]) // DELETE
      .mockResolvedValueOnce([{ url: 'https://cdn/b.jpg' }]) // syncAvatar SELECT
      .mockResolvedValueOnce([]) // syncAvatar UPDATE
      .mockResolvedValueOnce([{ id: PHOTO_B, url: 'https://cdn/b.jpg', position: 0, created_at: new Date().toISOString() }]); // listPhotos
    const res = await service.deletePhoto(USER, PHOTO_A);
    expect(res).toEqual([
      { id: PHOTO_B, url: 'https://cdn/b.jpg', position: 0, createdAt: expect.any(String) },
    ]);
    expect(query.mock.calls.some((c) => /SET avatar_url = \$1/.test(c[0]))).toBe(true);
  });

  it('reorderPhotos applies partial id list without rejecting', async () => {
    query
      .mockResolvedValueOnce([]) // UPDATE position for PHOTO_A
      .mockResolvedValueOnce([]) // syncAvatar SELECT
      .mockResolvedValueOnce([]) // syncAvatar UPDATE
      .mockResolvedValueOnce([{ id: PHOTO_A, url: 'https://cdn/a.jpg', position: 1, created_at: new Date().toISOString() }]); // listPhotos
    const res = await service.reorderPhotos(USER, [PHOTO_A]);
    expect(res[0]?.id).toBe(PHOTO_A);
  });

  it('reorderPhotos applies the new order and resyncs the avatar', async () => {
    query
      .mockResolvedValueOnce([]) // UPDATE PHOTO_B pos 1
      .mockResolvedValueOnce([]) // UPDATE PHOTO_A pos 2
      .mockResolvedValueOnce([{ url: 'https://cdn/b.jpg' }]) // syncAvatar SELECT
      .mockResolvedValueOnce([]) // syncAvatar UPDATE
      .mockResolvedValueOnce([
        { id: PHOTO_B, url: 'https://cdn/b.jpg', position: 1, created_at: new Date().toISOString() },
        { id: PHOTO_A, url: 'https://cdn/a.jpg', position: 2, created_at: new Date().toISOString() },
      ]); // listPhotos (result)
    const res = await service.reorderPhotos(USER, [PHOTO_B, PHOTO_A]);
    expect(res[0]?.id).toBe(PHOTO_B);
    expect(query.mock.calls.some((c) => /UPDATE user_photos SET position/.test(c[0]))).toBe(true);
  });
});

describe('UsersService — setCover', () => {
  let service: UsersService;
  let query: jest.Mock;

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([]);
    const mod = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: PresenceService, useValue: {} },
        { provide: MessagingService, useValue: {} },
        { provide: S3Service, useValue: {} },
        { provide: BlocksService, useValue: {} },
      ],
    }).compile();
    service = mod.get(UsersService);
  });

  it('setCover clear nulls cover_url', async () => {
    query
      .mockResolvedValueOnce([]) // UPDATE cover_url = NULL
      .mockResolvedValueOnce([
        {
          id: USER,
          email: 'a@b.c',
          display_name: 'Ada',
          avatar_url: null,
          cover_url: null,
          bio: null,
          verification_level: 'none',
          visibility: 'public',
          goals: [],
          interests: [],
          phone: null,
          age: null,
          date_of_birth: null,
          hometown_city: null,
          hometown_country: null,
          show_age: true,
          show_hometown: true,
          friends_see_online_status: true,
          subscription_tier: 'free',
          id_verification_status: 'none',
          created_at: new Date().toISOString(),
        },
      ]) // getProfile SELECT
      .mockResolvedValueOnce([]) // getPhotoUrls
      .mockResolvedValueOnce([]); // getSocialLinks
    const profile = await service.setCover(USER, { clear: true });
    expect(profile.coverUrl).toBeNull();
    expect(query.mock.calls.some((c) => /SET cover_url = NULL/.test(c[0]))).toBe(true);
  });

  it('setCover without photoId or clear returns profile unchanged', async () => {
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          email: 'a@b.c',
          display_name: 'Ada',
          avatar_url: null,
          cover_url: null,
          bio: null,
          verification_level: 'none',
          visibility: 'public',
          goals: [],
          interests: [],
          phone: null,
          age: null,
          date_of_birth: null,
          hometown_city: null,
          hometown_country: null,
          show_age: true,
          show_hometown: true,
          friends_see_online_status: true,
          subscription_tier: 'free',
          id_verification_status: 'none',
          created_at: new Date().toISOString(),
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ pts: 0 }]);
    const profile = await service.setCover(USER, {});
    expect(profile.coverUrl).toBeNull();
  });

  it('setCover rejects unknown photoId', async () => {
    query.mockResolvedValueOnce([]); // SELECT url → not found
    await expect(service.setCover(USER, { photoId: PHOTO_A })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('setCover writes gallery url onto users.cover_url', async () => {
    query
      .mockResolvedValueOnce([{ url: 'https://cdn/a.jpg' }]) // SELECT url
      .mockResolvedValueOnce([]) // UPDATE cover_url ($1 = url, $2 = userId)
      .mockResolvedValueOnce([
        {
          id: USER,
          email: 'a@b.c',
          display_name: 'Ada',
          avatar_url: null,
          cover_url: 'https://cdn/a.jpg',
          bio: null,
          verification_level: 'none',
          visibility: 'public',
          goals: [],
          interests: [],
          phone: null,
          age: null,
          date_of_birth: null,
          hometown_city: null,
          hometown_country: null,
          show_age: true,
          show_hometown: true,
          friends_see_online_status: true,
          subscription_tier: 'free',
          id_verification_status: 'none',
          created_at: new Date().toISOString(),
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ pts: 0 }]);
    const profile = await service.setCover(USER, { photoId: PHOTO_A });
    expect(profile.coverUrl).toBe('https://cdn/a.jpg');
    const update = query.mock.calls.find((c) => /SET cover_url = \$1/.test(c[0]));
    expect(update).toBeDefined();
    expect(update?.[1]).toEqual(['https://cdn/a.jpg', USER]);
  });
});

describe('UsersService — public profile trust fields', () => {
  let service: UsersService;
  let query: jest.Mock;
  const whichAreOnline = jest.fn().mockResolvedValue(new Set<string>());
  const hasBlocked = jest.fn().mockResolvedValue(false);
  const isBlocked = jest.fn().mockResolvedValue(false);
  const permissionFor = jest
    .fn()
    .mockResolvedValue({ matched: false, sharedInterests: [], canMessage: 'none', conversation: null });

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([]);
    hasBlocked.mockClear().mockResolvedValue(false);
    isBlocked.mockClear().mockResolvedValue(false);
    whichAreOnline.mockClear().mockResolvedValue(new Set<string>());
    permissionFor.mockClear().mockResolvedValue({
      matched: false,
      sharedInterests: [],
      canMessage: 'none',
      conversation: null,
    });
    const mod = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: PresenceService, useValue: { whichAreOnline } },
        { provide: MessagingService, useValue: { permissionFor } },
        { provide: S3Service, useValue: {} },
        { provide: BlocksService, useValue: { hasBlocked, isBlocked } },
      ],
    }).compile();
    service = mod.get(UsersService);
  });

  it('exposes verificationScore + idVerified derived from the ladder/ID status', async () => {
    query.mockResolvedValueOnce([
      {
        id: USER,
        display_name: 'Ada',
        avatar_url: null,
        bio: null,
        verification_level: 'phone',
        id_verification_status: 'verified',
        goals: [],
      },
    ]);
    const profile = await service.getPublicProfile(USER);
    expect(profile.verificationScore).toBe(45); // phone rung
    expect(profile.idVerified).toBe(true);
    // No viewerId passed → no relationship block (and no messaging call).
    expect(profile.relationship).toBeUndefined();
  });

  it('reports idVerified=false when the ID is only pending', async () => {
    query.mockResolvedValueOnce([
      {
        id: USER,
        display_name: 'Grace',
        avatar_url: null,
        bio: null,
        verification_level: 'none',
        id_verification_status: 'pending',
        goals: [],
      },
    ]);
    const profile = await service.getPublicProfile(USER);
    expect(profile.verificationScore).toBe(0);
    expect(profile.idVerified).toBe(false);
  });

  it('sets blockedByViewer (directional) when a viewer has blocked the subject', async () => {
    hasBlocked.mockResolvedValueOnce(true);
    query.mockResolvedValueOnce([
      {
        id: USER,
        display_name: 'Ada',
        avatar_url: null,
        bio: null,
        verification_level: 'none',
        id_verification_status: 'none',
        goals: [],
      },
    ]);
    const VIEWER = '99999999-9999-4999-9999-999999999999';
    const profile = await service.getPublicProfile(USER, VIEWER);
    expect(profile.blockedByViewer).toBe(true);
    expect(hasBlocked).toHaveBeenCalledWith(VIEWER, USER);
  });

  it('omits blockedByViewer when no viewer is supplied', async () => {
    query.mockResolvedValueOnce([
      {
        id: USER,
        display_name: 'Ada',
        avatar_url: null,
        bio: null,
        verification_level: 'none',
        id_verification_status: 'none',
        goals: [],
      },
    ]);
    const profile = await service.getPublicProfile(USER);
    expect(profile.blockedByViewer).toBeUndefined();
    expect(hasBlocked).not.toHaveBeenCalled();
  });

  it('buckets distanceMeters when ST_Distance returns a value for the viewer pair', async () => {
    const VIEWER = '99999999-9999-4999-9999-999999999999';
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          display_name: 'Ada',
          avatar_url: null,
          bio: null,
          verification_level: 'email',
          id_verification_status: 'none',
          goals: [],
          show_age: false,
          show_hometown: false,
          age: null,
          hometown_city: null,
          hometown_country: null,
        },
      ]) // public user row
      .mockResolvedValueOnce([{ meters: 342 }]) // distanceBetween
      .mockResolvedValueOnce([]) // gamification / status
      .mockResolvedValueOnce([]); // photos

    const profile = await service.getPublicProfile(USER, VIEWER);
    expect(profile.distanceMeters).toBe(0);
    const distanceCall = query.mock.calls.find((c) => /ST_Distance/.test(String(c[0])));
    expect(distanceCall).toBeDefined();
    expect(distanceCall?.[1]).toEqual([VIEWER, USER]);
    const pinCall = query.mock.calls.find((c) => /ST_SnapToGrid/.test(String(c[0])));
    expect(pinCall).toBeDefined();
    expect(String(pinCall?.[0])).not.toMatch(/ST_Y\(location::geometry\)|ST_X\(location::geometry\)/);
    expect(pinCall?.[1]).toEqual([USER]);
  });

  it('omits distanceMeters when either user has no location', async () => {
    const VIEWER = '99999999-9999-4999-9999-999999999999';
    query
      .mockResolvedValueOnce([
        {
          id: USER,
          display_name: 'Ada',
          avatar_url: null,
          bio: null,
          verification_level: 'email',
          id_verification_status: 'none',
          goals: [],
        },
      ])
      .mockResolvedValueOnce([]) // distanceBetween → no row
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const profile = await service.getPublicProfile(USER, VIEWER);
    expect(profile.distanceMeters).toBeUndefined();
  });
});

describe('UsersService — profile createdAt', () => {
  let service: UsersService;
  let query: jest.Mock;

  const buildRow = (createdAt: unknown) => ({
    id: USER,
    email: 'a@b.co',
    display_name: 'Ada',
    avatar_url: null,
    bio: null,
    verification_level: 'none',
    visibility: 'public',
    goals: [],
    interests: [],
    phone: null,
    age: null,
    date_of_birth: null,
    hometown_city: null,
    hometown_country: null,
    show_age: true,
    show_hometown: true,
    subscription_tier: 'free',
    id_verification_status: 'none',
    created_at: createdAt,
  });

  beforeEach(async () => {
    query = jest.fn();
    const mod = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: PresenceService, useValue: {} },
        { provide: MessagingService, useValue: {} },
        { provide: S3Service, useValue: {} },
        { provide: BlocksService, useValue: {} },
      ],
    }).compile();
    service = mod.get(UsersService);
  });

  // getProfile: user row → getPhotoUrls → getSocialLinks → strikeRows
  const mockProfileReads = (createdAt: unknown): void => {
    query
      .mockResolvedValueOnce([buildRow(createdAt)]) // SELECT user
      .mockResolvedValueOnce([]) // photos
      .mockResolvedValueOnce([]) // social links
      .mockResolvedValueOnce([{ pts: 0 }]); // strikes query
  };

  it('passes through a valid created_at as ISO', async () => {
    mockProfileReads('2026-06-01T12:00:00.000Z');
    const profile = await service.getProfile(USER);
    expect(profile.createdAt).toBe('2026-06-01T12:00:00.000Z');
  });

  it('falls back to a valid ISO (no RangeError) when created_at is null/invalid', async () => {
    mockProfileReads(null);
    const profile = await service.getProfile(USER);
    // Must not throw and must be a parseable ISO timestamp.
    expect(Number.isNaN(Date.parse(profile.createdAt))).toBe(false);
  });
});

describe('UsersService — deleteAccount', () => {
  let service: UsersService;
  let query: jest.Mock;
  let runnerQuery: jest.Mock;
  let markOffline: jest.Mock;
  let deleteUserObjects: jest.Mock;
  let commitTransaction: jest.Mock;
  let notifyRevocation: jest.Mock;
  let rollbackTransaction: jest.Mock;
  let release: jest.Mock;

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([]);
    runnerQuery = jest.fn().mockResolvedValue([]).mockResolvedValueOnce([{ password_hash: null, auth_version: 1 }]);
    markOffline = jest.fn().mockResolvedValue(undefined);
    deleteUserObjects = jest.fn().mockResolvedValue(0);
    commitTransaction = jest.fn().mockResolvedValue(undefined);
    notifyRevocation = jest.fn();
    rollbackTransaction = jest.fn().mockResolvedValue(undefined);
    release = jest.fn().mockResolvedValue(undefined);
    const createQueryRunner = jest.fn().mockReturnValue({
      connect: jest.fn().mockResolvedValue(undefined),
      startTransaction: jest.fn().mockResolvedValue(undefined),
      commitTransaction,
      rollbackTransaction,
      release,
      query: runnerQuery,
      manager: { query: runnerQuery },
    });
    const mod = await Test.createTestingModule({
      providers: [
        UsersService,
        {
          provide: getDataSourceToken(),
          useValue: { query, createQueryRunner } as unknown as DataSource,
        },
        { provide: PresenceService, useValue: { markOffline } },
        { provide: SessionRevocationNotifier, useValue: { notify: notifyRevocation } },
        { provide: MessagingService, useValue: {} },
        { provide: S3Service, useValue: { deleteUserObjects } },
        { provide: BlocksService, useValue: {} },
      ],
    }).compile();
    service = mod.get(UsersService);
  });

  it('rejects without the literal confirm phrase and never touches the DB', async () => {
    await expect(service.deleteAccount(USER, 'delete')).rejects.toBeInstanceOf(BadRequestException);
    expect(query).not.toHaveBeenCalled();
    expect(runnerQuery).not.toHaveBeenCalled();
  });

  it.each([undefined, 0, 1, Number.NaN, Number.POSITIVE_INFINITY, Math.floor(Date.now()/1000)+3600])('rejects missing or invalid recent authentication: %s', async (authenticatedAt) => {
    query.mockResolvedValueOnce([{ id: USER, password_hash: null, auth_version: 1 }]);
    await expect(service.deleteAccount(USER, 'DELETE', undefined, authenticatedAt)).rejects.toMatchObject({
      response: { code: 'account.recent_auth_required' },
    });
    expect(runnerQuery).not.toHaveBeenCalled();
    expect(markOffline).not.toHaveBeenCalled();
    expect(deleteUserObjects).not.toHaveBeenCalled();
  });

  it('deletes an OAuth-only account (null hash) — purges external state + cascades', async () => {
    query.mockResolvedValueOnce([{ id: USER, password_hash: null, auth_version: 1 }]); // SELECT user
    await service.deleteAccount(USER, 'DELETE', undefined, Math.floor(Date.now() / 1000));

    expect(markOffline).toHaveBeenCalledWith(USER);
    expect(deleteUserObjects).toHaveBeenCalledWith(USER);
    expect(commitTransaction.mock.invocationCallOrder[0]).toBeLessThan(markOffline.mock.invocationCallOrder[0]!);
    expect(notifyRevocation).toHaveBeenCalledWith(USER);
    expect(commitTransaction.mock.invocationCallOrder[0]).toBeLessThan(notifyRevocation.mock.invocationCallOrder[0]!);
    expect(commitTransaction.mock.invocationCallOrder[0]).toBeLessThan(deleteUserObjects.mock.invocationCallOrder[0]!);
    // conversations cleared (array isn't an FK) then the user row (cascades the rest).
    expect(runnerQuery.mock.calls.some((c) => /DELETE FROM conversations/.test(c[0]))).toBe(true);
    const statements = runnerQuery.mock.calls.map((c) => String(c[0]));
    expect(statements.findIndex(sql => sql.includes('UPDATE waves'))).toBeLessThan(statements.findIndex(sql => sql.includes('DELETE FROM conversations')));
    expect(statements.findIndex(sql => sql.includes('UPDATE user_id_verifications'))).toBeLessThan(statements.findIndex(sql => sql.includes('DELETE FROM users')));
    expect(runnerQuery.mock.calls.some((c) => /DELETE FROM users/.test(c[0]))).toBe(true);
  });

  it('does not remove external state when a database DELETE is denied', async () => {
    query.mockResolvedValueOnce([{ id: USER, password_hash: null, auth_version: 1 }]);
    const denied = new Error('permission denied');
    runnerQuery.mockResolvedValueOnce([]).mockRejectedValueOnce(denied);
    await expect(service.deleteAccount(USER, 'DELETE', undefined, Math.floor(Date.now() / 1000))).rejects.toBe(denied);
    expect(rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(notifyRevocation).not.toHaveBeenCalled();
    expect(markOffline).not.toHaveBeenCalled();
    expect(deleteUserObjects).not.toHaveBeenCalled();
  });

  it('does not remove external state when commit fails', async () => {
    query.mockResolvedValueOnce([{ id: USER, password_hash: null, auth_version: 1 }]);
    const failure = new Error('commit failed');
    commitTransaction.mockRejectedValueOnce(failure);
    await expect(service.deleteAccount(USER, 'DELETE', undefined, Math.floor(Date.now() / 1000))).rejects.toBe(failure);
    expect(notifyRevocation).not.toHaveBeenCalled();
    expect(rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(markOffline).not.toHaveBeenCalled();
    expect(deleteUserObjects).not.toHaveBeenCalled();
  });

  it.each([
    { password_hash: null, auth_version: 2 },
    { password_hash: 'changed-credential-hash', auth_version: 1 },
  ])('rejects changed credentials after initial verification', async (current) => {
    query.mockResolvedValueOnce([{ id: USER, password_hash: null, auth_version: 1 }]);
    runnerQuery.mockReset().mockResolvedValueOnce([current]);
    await expect(service.deleteAccount(USER, 'DELETE', undefined, Math.floor(Date.now() / 1000))).rejects.toMatchObject({
      response: { code: 'account.credentials_changed' },
    });
    expect(runnerQuery).toHaveBeenCalledTimes(1);
    expect(runnerQuery).toHaveBeenCalledWith(expect.stringContaining('FOR UPDATE'), [USER]);
    expect(rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(markOffline).not.toHaveBeenCalled();
    expect(deleteUserObjects).not.toHaveBeenCalled();
  });

  it('rejects an account removed before the lock is acquired', async () => {
    query.mockResolvedValueOnce([{ id: USER, password_hash: null, auth_version: 1 }]);
    runnerQuery.mockReset().mockResolvedValueOnce([]);
    await expect(service.deleteAccount(USER, 'DELETE', undefined, Math.floor(Date.now() / 1000))).rejects.toBeInstanceOf(NotFoundException);
    expect(runnerQuery).toHaveBeenCalledTimes(1);
    expect(rollbackTransaction).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
    expect(commitTransaction).not.toHaveBeenCalled();
    expect(markOffline).not.toHaveBeenCalled();
    expect(deleteUserObjects).not.toHaveBeenCalled();
  });

  it('rejects a password account when the password is wrong', async () => {
    // bcrypt hash of 'correct-pw'; 'wrong-pw' will not match.
    const hash = '$2b$10$N9qo8uLOickgx2ZMRZoMy.Mrq4n0Z5Q1l8t9xq1Z5Q1l8t9xq1Zu';
    query.mockResolvedValueOnce([{ id: USER, password_hash: hash, auth_version: 1 }]);
    await expect(service.deleteAccount(USER, 'DELETE', 'wrong-pw')).rejects.toMatchObject({
      response: { code: 'account.password_mismatch' },
    });
    expect(runnerQuery).not.toHaveBeenCalled();
  });
});


describe('UsersService — private S3 media delivery', () => {
  it('returns a signed URL for a photo owned by the requested user', async () => {
    const userId = '11111111-1111-4111-8111-111111111111';
    const mediaUrl = 'https://g88-uploads-dev.s3.eu-north-1.amazonaws.com/photos/11111111-1111-4111-8111-111111111111/photo.jpg';
    const signedUrl = 'https://signed.example/read';
    const query = jest.fn().mockResolvedValue([
      { id: 'photo-1', url: mediaUrl, position: 0, created_at: new Date().toISOString() },
    ]);
    const mediaReadUrl = jest.fn().mockResolvedValue(signedUrl);
    const mod = await Test.createTestingModule({
      providers: [
        UsersService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: PresenceService, useValue: {} },
        { provide: MessagingService, useValue: {} },
        { provide: S3Service, useValue: { mediaReadUrl } },
        { provide: BlocksService, useValue: {} },
      ],
    }).compile();
    const service = mod.get(UsersService);

    const photos = await service.listPhotos(userId);

    expect(photos[0]?.url).toBe(signedUrl);
    expect(mediaReadUrl).toHaveBeenCalledWith(mediaUrl, userId);
  });
});

