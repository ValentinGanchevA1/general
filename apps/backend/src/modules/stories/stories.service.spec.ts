import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  NotFoundException,
} from '@nestjs/common';
import type { DataSource } from 'typeorm';

import { STORY_LIMITS, STRIKE_THRESHOLDS } from '@g88/shared';

import { S3Service } from '../../common/s3.service';
import { REDIS_CLIENT } from '../../config/redis.provider';
import { RealtimeGateway } from '../../realtime/realtime.gateway';
import { StoriesService } from './stories.service';

describe('StoriesService', () => {
  let service: StoriesService;
  let query: jest.Mock;
  let redisSet: jest.Mock;
  let redisEval: jest.Mock;
  let storyPresignedUrl: jest.Mock;
  let mediaReadUrl: jest.Mock;
  let emitStoryNew: jest.Mock;

  const USER = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const OTHER = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const PUBLIC_URL =
    'https://g88-uploads-dev.s3.eu-north-1.amazonaws.com/stories/' +
    USER +
    '/media-uuid.jpg';
  const EXTERNAL_URL = 'https://evil.example/pic.jpg';
  const OTHER_USER_URL =
    'https://g88-uploads-dev.s3.eu-north-1.amazonaws.com/stories/bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb/x.jpg';

  type GateUser = {
    verification_level: 'none' | 'email' | 'phone' | 'selfie' | 'id';
    created_at: Date;
    story_suspended_until: Date | null;
  };

  const phoneUser: GateUser = {
    verification_level: 'phone',
    created_at: new Date('2026-01-01T00:00:00Z'),
    story_suspended_until: null,
  };
  const emailOldUser: GateUser = {
    verification_level: 'email',
    created_at: new Date(Date.now() - 48 * 3600_000),
    story_suspended_until: null,
  };
  const emailNewUser: GateUser = {
    verification_level: 'email',
    created_at: new Date(Date.now() - 60 * 60_000),
    story_suspended_until: null,
  };
  const noneUser: GateUser = {
    verification_level: 'none',
    created_at: new Date('2026-01-01T00:00:00Z'),
    story_suspended_until: null,
  };

  function mockUserAndStrikes(user: GateUser, strikePts = 0) {
    query.mockResolvedValueOnce([user]).mockResolvedValueOnce([{ pts: strikePts }]);
  }

  function expectStoryBlockPredicate(sql: string): void {
    expect(sql).toContain('user_blocks');
    expect(sql).toContain('ub.blocker_id = $2');
    expect(sql).toContain('ub.blocked_id = s.author_id');
    expect(sql).toContain('ub.blocker_id = s.author_id');
    expect(sql).toContain('ub.blocked_id = $2');
  }

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([]);
    redisSet = jest.fn().mockResolvedValue('OK');
    redisEval = jest.fn().mockResolvedValue(0);
    storyPresignedUrl = jest.fn().mockResolvedValue({
      uploadUrl: 'https://s3.example/put',
      publicUrl: PUBLIC_URL,
    });
    mediaReadUrl = jest.fn().mockImplementation(async (url: string) => `signed:${url}`);
    emitStoryNew = jest.fn();

    const mod = await Test.createTestingModule({
      providers: [
        StoriesService,
        {
          provide: getDataSourceToken(),
          useValue: { query } as unknown as DataSource,
        },
        { provide: S3Service, useValue: { storyPresignedUrl, mediaReadUrl } },
        { provide: RealtimeGateway, useValue: { emitStoryNew } },
        {
          provide: REDIS_CLIENT,
          useValue: { set: redisSet, eval: redisEval },
        },
      ],
    }).compile();
    service = mod.get(StoriesService);
  });

  describe('assertCanPost / presign gate', () => {
    it('rejects email_unverified before S3', async () => {
      query.mockResolvedValueOnce([noneUser]);
      await expect(
        service.presign(USER, { contentType: 'image/jpeg' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(storyPresignedUrl).not.toHaveBeenCalled();
      expect(redisSet).not.toHaveBeenCalled();
    });

    it('rejects account_too_new for email-only under 24h', async () => {
      mockUserAndStrikes(emailNewUser);
      await expect(
        service.presign(USER, { contentType: 'image/jpeg' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.account_too_new' }),
      });
      expect(storyPresignedUrl).not.toHaveBeenCalled();
    });

    it('rejects rate limit for email-only at softerGateMaxPer24h', async () => {
      mockUserAndStrikes(emailOldUser);
      query
        .mockResolvedValueOnce([{ n: STORY_LIMITS.softerGateMaxPer24h }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ pts: 1 }]);
      await expect(
        service.presign(USER, { contentType: 'image/jpeg' }),
      ).rejects.toBeInstanceOf(HttpException);
      expect(storyPresignedUrl).not.toHaveBeenCalled();
    });

    it('phone+ skips age and stores Redis presign token', async () => {
      mockUserAndStrikes(phoneUser);
      query.mockResolvedValueOnce([{ n: 0 }]);
      const res = await service.presign(USER, { contentType: 'image/jpeg' });
      expect(res.publicUrl).toBe(PUBLIC_URL);
      expect(storyPresignedUrl).toHaveBeenCalledWith(USER, 'image/jpeg');
      expect(redisSet).toHaveBeenCalledWith(
        expect.stringMatching(new RegExp(`^story:presign:${USER}:`)),
        PUBLIC_URL,
        'EX',
        300,
      );
    });

    it('rejects phone_required when email-only has strikePoints >= phoneRequired', async () => {
      mockUserAndStrikes(emailOldUser, STRIKE_THRESHOLDS.phoneRequired);
      await expect(
        service.presign(USER, { contentType: 'image/jpeg' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.phone_required' }),
      });
      expect(storyPresignedUrl).not.toHaveBeenCalled();
    });

    it('rejects suspended when story_suspended_until is in the future', async () => {
      const suspended = {
        ...emailOldUser,
        story_suspended_until: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
      };
      mockUserAndStrikes(suspended, 0);
      await expect(
        service.presign(USER, { contentType: 'image/jpeg' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.suspended' }),
      });
      expect(storyPresignedUrl).not.toHaveBeenCalled();
    });

    it('rate limit at suspend threshold sets story_suspended_until', async () => {
      mockUserAndStrikes(emailOldUser);
      query
        .mockResolvedValueOnce([{ n: STORY_LIMITS.softerGateMaxPer24h }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ pts: STRIKE_THRESHOLDS.suspend }])
        .mockResolvedValueOnce([]);
      await expect(
        service.presign(USER, { contentType: 'image/jpeg' }),
      ).rejects.toBeInstanceOf(HttpException);
      const updateCalls = query.mock.calls.filter(
        (c: unknown[]) =>
          typeof c[0] === 'string' &&
          (c[0] as string).includes('story_suspended_until'),
      );
      expect(updateCalls.length).toBeGreaterThanOrEqual(1);
    });
  });

  describe('create — mediaUrl trust', () => {
    const dto = {
      mediaUrl: PUBLIC_URL,
      mediaType: 'image' as const,
      location: { lat: 42.7, lng: 23.3 },
    };

    function mockGateOk() {
      mockUserAndStrikes(phoneUser);
      query.mockResolvedValueOnce([{ n: 0 }]);
    }

    it('rejects external mediaUrl (wrong host/path)', async () => {
      mockGateOk();
      await expect(
        service.create(USER, { ...dto, mediaUrl: EXTERNAL_URL }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.media_url_untrusted' }),
      });
      expect(redisEval).not.toHaveBeenCalled();
    });

    it('rejects stories path owned by another user', async () => {
      mockGateOk();
      await expect(
        service.create(USER, { ...dto, mediaUrl: OTHER_USER_URL }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.media_url_untrusted' }),
      });
    });

    it('rejects valid path without live Redis presign token', async () => {
      mockGateOk();
      redisEval.mockResolvedValueOnce(0);
      await expect(service.create(USER, dto)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.media_url_untrusted' }),
      });
      expect(redisEval).toHaveBeenCalled();
      expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO stories'))).toBe(false);
    });

    it('rejects a second redemption of the same upload before insertion', async () => {
      // Model the atomic Redis return contract; actual Redis concurrency is a separate integration gate.
      redisEval.mockResolvedValueOnce(0);
      mockGateOk();
      await expect(service.create(USER, dto)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.media_url_untrusted' }),
      });
      expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO stories'))).toBe(false);
      expect(emitStoryNew).not.toHaveBeenCalled();
    });

    it('does not insert if token consumption has an unknown transport outcome', async () => {
      mockGateOk();
      redisEval.mockRejectedValueOnce(new Error('synthetic Redis unavailable'));
      await expect(service.create(USER, dto)).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'story.upload_authorization_unavailable' }),
      });
      expect(query.mock.calls.some(([sql]) => String(sql).includes('INSERT INTO stories'))).toBe(false);
      expect(redisEval).toHaveBeenCalledTimes(1);
    });

    it('rejects malformed mediaUrl', async () => {
      mockGateOk();
      await expect(
        service.create(USER, { ...dto, mediaUrl: 'not-a-url' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('accepts bound publicUrl and consumes Redis token before insert', async () => {
      mockGateOk();
      redisEval.mockResolvedValueOnce(1);
      query
        .mockResolvedValueOnce([{ n: 0 }])
        .mockResolvedValueOnce([
          {
            id: 'story-1',
            author_id: USER,
            media_url: PUBLIC_URL,
            media_type: 'image',
            caption: null,
            approx_lat: 42.7,
            approx_lng: 23.3,
            expires_at: new Date('2026-08-15T00:00:00Z'),
            created_at: new Date('2026-08-14T00:00:00Z'),
            view_count: 0,
            reaction_count: 0,
            location_h3_r7: 'cell7',
          },
        ])
        .mockResolvedValueOnce([
          {
            display_name: 'Me',
            avatar_url: null,
            verification_level: 'phone',
          },
        ]);

      const card = await service.create(USER, dto);

      expect(redisEval).toHaveBeenCalledWith(expect.stringContaining("redis.call('DEL', KEYS[1])"), 1,
        expect.stringMatching(new RegExp(`^story:presign:${USER}:`)), PUBLIC_URL);
      expect(card.id).toBe('story-1');
      expect(card.mediaUrl).toBe(`signed:${PUBLIC_URL}`);
      expect(mediaReadUrl).toHaveBeenCalledWith(PUBLIC_URL, USER);
      expect(emitStoryNew).toHaveBeenCalledWith(
        expect.objectContaining({
          story: expect.objectContaining({ id: 'story-1' }),
        }),
      );
    });
  });

  describe('direct interaction block isolation', () => {
    it('recordView treats a blocked-author story as not found before any view write', async () => {
      query.mockResolvedValueOnce([]);

      await expect(service.recordView(USER, 's1')).rejects.toBeInstanceOf(NotFoundException);

      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0]!;
      expectStoryBlockPredicate(String(sql));
      expect(params).toEqual(['s1', USER]);
      expect(String(sql)).not.toContain('story_views');
    });

    it('react treats a blocked-author story as not found before any reaction write', async () => {
      query.mockResolvedValueOnce([]);

      await expect(service.react(USER, 's1', 'heart')).rejects.toBeInstanceOf(NotFoundException);

      expect(query).toHaveBeenCalledTimes(1);
      const [sql, params] = query.mock.calls[0]!;
      expectStoryBlockPredicate(String(sql));
      expect(params).toEqual(['s1', USER]);
      expect(String(sql)).not.toContain('story_reactions');
    });

    it('recordView preserves normal writes for an accessible foreign story', async () => {
      query
        .mockResolvedValueOnce([{ author_id: OTHER }])
        .mockResolvedValueOnce([{ story_id: 's1' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ view_count: 3 }]);

      const result = await service.recordView(USER, 's1');

      expect(result).toEqual({ viewed: true, viewCount: 3 });
      expectStoryBlockPredicate(String(query.mock.calls[0]![0]));
      expect(String(query.mock.calls[1]![0])).toContain('INSERT INTO story_views');
    });
  });

  describe('react / remove guards', () => {
    it('rejects self-react', async () => {
      query.mockResolvedValueOnce([{ author_id: USER }]);
      await expect(service.react(USER, 's1', 'heart')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expectStoryBlockPredicate(String(query.mock.calls[0]![0]));
    });

    it('remove returns not found when no row updated', async () => {
      query.mockResolvedValueOnce([]);
      await expect(service.remove(USER, 's1')).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
