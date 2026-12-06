import { SessionRevocationNotifier } from '../auth/session-revocation-notifier';
// apps/backend/src/modules/users/users.service.spec.ts
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import { BadRequestException, NotFoundException } from '@nestjs/common';

import { UsersService } from './users.service';
import { AccountDeletionWorker, validateDeletionTarget } from './account-deletion-worker';
import { assertStagingWorkerConfiguration, workerMetadataSql } from '../../config/staging-runtime-attestation-workers';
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
    query = jest.fn(async (sql: string) => {
      if (sql.includes('SELECT id, display_name,') && sql.includes("visibility = 'public'")) {
        return await query.mock.results[0]?.value ?? [];
      }
      return [];
    });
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

  it('denies blocked viewers before reading profile or location data', async () => {
    const viewer = '99999999-9999-4999-9999-999999999999';
    isBlocked.mockResolvedValueOnce(true);
    await expect(service.getPublicProfile(USER, viewer)).rejects.toBeInstanceOf(NotFoundException);
    expect(query).not.toHaveBeenCalled();
    expect(whichAreOnline).not.toHaveBeenCalled();
    expect(permissionFor).not.toHaveBeenCalled();
  });

  it.each(['private visibility', 'bilateral block', 'deleted subject', 'deleted viewer'])(
    'denies a profile after %s commits during pending presence lookup', async () => {
      const viewer = '99999999-9999-4999-9999-999999999999';
      const row = { id: USER, display_name: 'Synthetic', avatar_url: null, cover_url: null, verification_level: 'none', goals: [] };
      let finish!: (value: Set<string>) => void;
      let entered!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      whichAreOnline.mockImplementationOnce(() => {
        entered();
        return new Promise<Set<string>>(resolve => { finish = resolve; });
      });
      query.mockResolvedValue([]);
      query.mockResolvedValueOnce([row]);
      const pending = service.getPublicProfile(USER, viewer);
      await Promise.race([started, pending.then(() => { throw new Error('Expected presence barrier'); })]);
      finish(new Set([USER]));
      await expect(pending).rejects.toBeInstanceOf(NotFoundException);
      const profileReads = query.mock.calls.filter(([sql]) => String(sql).includes('SELECT id, display_name,'));
      expect(profileReads).toHaveLength(2);
      expect(profileReads[1]?.[0]).toContain('user_blocks');
      expect(profileReads[1]?.[0]).toContain('viewer.deleted_at IS NULL');
      expect(profileReads[1]?.[1]).toEqual([USER, viewer]);
    },
  );

  it('does not disclose stale personal fields after a profile preference changes during enrichment', async () => {
    const row = { id: USER, display_name: 'Synthetic', avatar_url: null, cover_url: null,
      verification_level: 'none', goals: [], show_age: true, age: 30 };
    query.mockImplementation(async (sql: string) =>
      sql.includes('SELECT id, display_name,') ? [{ ...row, show_age: false }] : []);
    query.mockResolvedValueOnce([row]);
    await expect(service.getPublicProfile(USER)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('omits all hidden personal fields even when stored values exist', async () => {
    query.mockResolvedValueOnce([{ id: USER, display_name: 'Fixture', avatar_url: null, cover_url: null,
      verification_level: 'none', goals: [], occupation: 'Private occupation', age: 30,
      hometown_city: 'Private city', hometown_country: 'BG', gender: 'self_describe',
      gender_self_describe: 'Private gender', sexual_orientation: 'self_describe',
      orientation_self_describe: 'Private orientation', nationality: 'BG',
      show_occupation: false, show_age: false, show_hometown: false,
      show_gender: false, show_orientation: false, show_nationality: false }]);
    const profile = await service.getPublicProfile(USER);
    for (const field of ['occupation', 'age', 'hometownCity', 'hometownCountry', 'gender',
      'genderSelfDescribe', 'sexualOrientation', 'orientationSelfDescribe', 'nationality']) {
      expect(profile).not.toHaveProperty(field);
    }
  });

  it('rejects public visibility with a removed date of birth without database mutation', async () => {
    await expect(service.updateProfile(USER, { visibility: 'public', dateOfBirth: null }))
      .rejects.toMatchObject({ response: { code: 'profile.age_required' } });
    expect(query).not.toHaveBeenCalled();
  });

  it.each([['invalid-date', 'profile.invalid_dob'], ['2099-01-01', 'profile.underage']])(
    'rejects invalid or underage date %s before mutation', async (dateOfBirth, code) => {
      await expect(service.updateProfile(USER, { dateOfBirth })).rejects.toMatchObject({ response: { code } });
      expect(query).not.toHaveBeenCalled();
    });

  it('forces private visibility when date of birth is removed', async () => {
    const read = jest.spyOn(service, 'getProfile').mockResolvedValue({} as Awaited<ReturnType<UsersService['getProfile']>>);
    try {
      await service.updateProfile(USER, { dateOfBirth: null });
      expect(query).toHaveBeenCalledWith(expect.stringContaining("visibility = 'private'"), [USER, null]);
    } finally { read.mockRestore(); }
  });

  it('uses an atomic adult-age predicate when enabling public visibility', async () => {
    await expect(service.updateProfile(USER, { visibility: 'public' }))
      .rejects.toMatchObject({ response: { code: 'profile.age_required' } });
    expect(query).toHaveBeenCalledWith(expect.stringContaining("date_of_birth <= (CURRENT_DATE - INTERVAL '18 years')"), [USER, 'public']);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it('does not expose non-finite map coordinates or invalid distances', async () => {
    const viewer = '99999999-9999-4999-9999-999999999999';
    query.mockResolvedValueOnce([{ id: USER, display_name: 'Fixture', avatar_url: null, cover_url: null,
      verification_level: 'none', goals: [] }])
      .mockResolvedValueOnce([{ meters: -1 }]).mockResolvedValueOnce([{ lat: 'NaN', lng: '27.9' }]);
    const profile = await service.getPublicProfile(USER, viewer);
    expect(profile).not.toHaveProperty('distanceMeters');
    expect(profile).not.toHaveProperty('mapLat');
    expect(profile).not.toHaveProperty('mapLng');
  });

  it('publishes presence invalidation only after a successful privacy update', async () => {
    const notify = jest.fn();
    Object.assign(service, { presencePrivacy: { notify } });
    const read = jest.spyOn(service, 'getProfile').mockResolvedValue({} as Awaited<ReturnType<UsersService['getProfile']>>);
    try {
      query.mockImplementationOnce(async () => {
        expect(notify).not.toHaveBeenCalled();
        return [{ id: USER }];
      });
      await service.updateProfile(USER, { friendsSeeOnlineStatus: false });
      expect(notify).toHaveBeenCalledWith(USER);
      notify.mockClear();
      query.mockResolvedValueOnce([]);
      await service.updateProfile(USER, { friendsSeeOnlineStatus: false });
      expect(notify).not.toHaveBeenCalled();
      query.mockRejectedValueOnce(new Error('update failed'));
      await expect(service.updateProfile(USER, { friendsSeeOnlineStatus: false })).rejects.toThrow('update failed');
      expect(notify).not.toHaveBeenCalled();
    } finally { read.mockRestore(); }
  });

  it('writes explicit privacy opt-outs without coercing false to defaults', async () => {
    const read = jest.spyOn(service, 'getProfile').mockResolvedValue({} as Awaited<ReturnType<UsersService['getProfile']>>);
    try {
      await service.updateProfile(USER, { showOccupation: false, showAge: false, showHometown: false,
        showGender: false, showOrientation: false, showNationality: false, friendsSeeOnlineStatus: false });
      expect(query).toHaveBeenCalledTimes(1);
      expect(query).toHaveBeenCalledWith(expect.stringContaining('show_occupation = $2'),
        [USER, false, false, false, false, false, false, false]);
      expect(String(query.mock.calls[0]?.[0])).toContain('friends_see_online_status = $8');
    } finally { read.mockRestore(); }
  });

  it('clears stale self-description when gender and orientation are removed', async () => {
    const read = jest.spyOn(service, 'getProfile').mockResolvedValue({} as Awaited<ReturnType<UsersService['getProfile']>>);
    try {
      await service.updateProfile(USER, { gender: null, genderSelfDescribe: 'must not persist',
        sexualOrientation: null, orientationSelfDescribe: 'must not persist' });
      expect(query).toHaveBeenCalledWith(expect.stringContaining('gender_self_describe = $3'), [USER, null, null, null, null]);
      expect(String(query.mock.calls[0]?.[0])).toContain('orientation_self_describe = $5');
    } finally { read.mockRestore(); }
  });

  it('checks a replacement DOB in the same statement that enables public visibility', async () => {
    const read = jest.spyOn(service, 'getProfile').mockResolvedValue({} as Awaited<ReturnType<UsersService['getProfile']>>);
    query.mockResolvedValueOnce([{ id: USER }]);
    try {
      await service.updateProfile(USER, { visibility: 'public', dateOfBirth: '1990-01-01' });
      expect(query).toHaveBeenCalledWith(expect.stringContaining("$3::date <= (CURRENT_DATE - INTERVAL '18 years')"), [USER, 'public', '1990-01-01']);
    } finally { read.mockRestore(); }
  });

  it('returns only snapped pin coordinates and kilometer-bucketed distance', async () => {
    const viewer = '99999999-9999-4999-9999-999999999999';
    query.mockResolvedValueOnce([{ id: USER, display_name: 'Fixture', avatar_url: null, cover_url: null,
      verification_level: 'none', goals: [] }])
      .mockResolvedValueOnce([{ meters: '1499' }]).mockResolvedValueOnce([{ lat: '43.20', lng: '27.90' }]);
    const profile = await service.getPublicProfile(USER, viewer);
    expect(profile).toMatchObject({ distanceMeters: 1000, mapLat: 43.2, mapLng: 27.9 });
    expect(query).toHaveBeenCalledWith(expect.stringContaining('ST_SnapToGrid(location::geometry, 0.02)'), [USER]);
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

  it.each([
    { approval: 'false', set: 'bio = $2, updated_at', params: [USER, 'Updated bio'] },
    {
      approval: 'true',
      set: 'bio = $2, open_to_dating = $3, seeking_genders = $4, updated_at',
      params: [USER, 'Updated bio', false, []],
    },
  ])('writes dating fields on profile edits only with approval $approval', async ({ approval, set, params }) => {
    const previousEnv = jest.replaceProperty(process, 'env', {
      ...process.env,
      NEXUS_DATING_ENABLED: 'true',
      NEXUS_DATING_RC1_APPROVED: approval,
    });
    try {
      query.mockResolvedValueOnce([]);
      mockProfileReads(null);

      await service.updateProfile(USER, { bio: 'Updated bio', openToDating: false, seekingGenders: [] });

      expect(query.mock.calls[0]).toEqual([expect.stringContaining(`UPDATE users SET ${set}`), params]);
    } finally {
      previousEnv.restore();
    }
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


describe('managed staging worker runtime isolation', () => {
  const host = 'db.dvpgvchvackudnjyosag.supabase.co';
  const env = {
    RENDER_SERVICE_ID: 'srv-dc3ccde8bjmc73f9jieg',
    DATABASE_URL: `postgresql://nexus_staging_api_login:API_TEST@${host}/postgres`,
    ACCOUNT_DELETION_DATABASE_URL: `postgresql://nexus_staging_deletion_worker:DELETE_TEST@${host}/postgres`,
    ACCOUNT_CLEANUP_DATABASE_URL: `postgresql://nexus_staging_cleanup_worker:CLEANUP_TEST@${host}/postgres`,
    ACCOUNT_DELETION_REQUIRE_WORKER: 'true',
    ACCOUNT_CLEANUP_ENABLED: 'true',
  };
  it('accepts distinct pinned staging worker configuration without network access', () => {
    expect(() => assertStagingWorkerConfiguration(env)).not.toThrow();
  });
  it.each([
    { ACCOUNT_DELETION_REQUIRE_WORKER: undefined },
    { ACCOUNT_CLEANUP_ENABLED: 'false' },
    { ACCOUNT_CLEANUP_DATABASE_URL: undefined },
    { ACCOUNT_CLEANUP_DATABASE_URL: env.ACCOUNT_CLEANUP_DATABASE_URL.replace('CLEANUP_TEST', '%44ELETE_TEST') },
    { NODE_TLS_REJECT_UNAUTHORIZED: '0' },
    { RENDER_SERVICE_ID: undefined },
    { ACCOUNT_DELETION_DATABASE_URL: env.ACCOUNT_DELETION_DATABASE_URL + '?sslmode=require&sslmode=disable' },
  ])('rejects unsafe staging runtime settings: %#', override => {
    expect(() => assertStagingWorkerConfiguration({ ...env, ...override })).toThrow('Restricted staging worker configuration unavailable');
  });
  it('does not use the legacy deletion transaction when protected staging configuration is missing', async () => {
    const previous = jest.replaceProperty(process, 'env', {
      ...process.env, ...env, ACCOUNT_DELETION_DATABASE_URL: undefined, ACCOUNT_DELETION_REQUIRE_WORKER: undefined,
    });
    const createQueryRunner = jest.fn();
    try {
      const worker = new AccountDeletionWorker({ createQueryRunner } as unknown as DataSource);
      await expect(worker.delete(USER, { password_hash: null, auth_version: 1 })).rejects.toMatchObject({ status: 503 });
      expect(createQueryRunner).not.toHaveBeenCalled();
    } finally { previous.restore(); }
  });
  it('rejects encoded password reuse in the generic runtime target validator', () => {
    expect(() => validateDeletionTarget(
      'postgresql://api:TEST@localhost/db',
      'postgresql://nexus_staging_deletion_worker:%54EST@localhost/db',
    )).toThrow();
  });
  describe('generic worker target validation boundaries (offline)', () => {
    const role = 'nexus_staging_deletion_worker';
    const runtime = 'postgresql://api:fixture-a@localhost:5432/db';
    const worker = 'postgresql://' + role + ':fixture-b@localhost/db';

    it('accepts equivalent default ports and a single sslmode option', () => {
      expect(validateDeletionTarget(runtime, worker + '?sslmode=verify-full')).toBe(role);
    });

    it('accepts only the requested cleanup role for the cleanup worker', () => {
      const cleanupRole = 'nexus_staging_cleanup_worker';
      const cleanup = worker.replace(role, cleanupRole);
      expect(validateDeletionTarget(runtime, cleanup, cleanupRole)).toBe(cleanupRole);
      expect(() => validateDeletionTarget(runtime, cleanup)).toThrow('Account deletion is temporarily unavailable.');
    });

    it.each([
      ['protocol', worker.replace('postgresql:', 'postgres:')],
      ['non-postgres', worker.replace('postgresql:', 'https:')],
      ['port', worker.replace('localhost', 'localhost:6543')],
      ['database', worker.replace('/db', '/other')],
      ['fragment', worker + '#unexpected'],
      ['empty worker password', worker.replace(':fixture-b@', '@')],
      ['encoded shared password', worker.replace('fixture-b', '%66ixture-a')],
      ['duplicate sslmode', worker + '?sslmode=require&sslmode=verify-full'],
      ['unreviewed option', worker + '?sslmode=require&options=unsafe'],
      ['malformed encoding', worker.replace('fixture-b', '%ZZ')],
      ['malformed URL', 'not-a-url'],
    ])('rejects %s without exposing URL details', (_label, candidate) => {
      expect(() => validateDeletionTarget(runtime, candidate)).toThrow('Account deletion is temporarily unavailable.');
    });

    it('rejects a runtime fragment and the same login even with distinct passwords', () => {
      expect(() => validateDeletionTarget(runtime + '#unexpected', worker)).toThrow();
      expect(() => validateDeletionTarget(runtime.replace('api:', role + ':'), worker)).toThrow();
    });

    it('requires an identical valid project suffix for pooler credentials', () => {
      const suffix = 'abcdefghijklmnopqrst';
      const host = 'fixture.pooler.supabase.com';
      const poolRuntime = 'postgresql://api.' + suffix + ':fixture-a@' + host + '/db';
      const poolWorker = 'postgresql://' + role + '.' + suffix + ':fixture-b@' + host + '/db';
      expect(validateDeletionTarget(poolRuntime, poolWorker)).toBe(role);
      expect(() => validateDeletionTarget(poolRuntime, poolWorker.replace(suffix, 'zyxwvutsrqponmlkjihg'))).toThrow();
      expect(() => validateDeletionTarget(poolRuntime.replace(suffix, 'short'), poolWorker.replace(suffix, 'short'))).toThrow();
    });
  });

  it('uses the same restrictive catalog predicates in runtime and read-only review', () => {
    for (const role of ['nexus_staging_deletion_worker', 'nexus_staging_cleanup_worker'] as const) {
      const runtime = workerMetadataSql(role, false);
      expect(runtime).toContain('pg_stat_ssl');
      expect(runtime).toContain('has_any_column_privilege');
      expect(runtime).toContain('has_sequence_privilege');
      expect(runtime).toContain('has_function_privilege');
      expect(runtime).not.toContain('transaction_read_only');
      expect(workerMetadataSql(role)).toContain('transaction_read_only');
    }
  });
});
