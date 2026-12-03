import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import { fuzzLocation } from '@g88/shared';

import { PresenceService } from './presence.service';
import { REDIS_CLIENT } from '../../config/redis.provider';

describe('PresenceService', () => {
  let service: PresenceService;
  let query: jest.Mock;
  let redis: {
    get: jest.Mock;
    mget: jest.Mock;
    eval: jest.Mock;
    zrevrange: jest.Mock;
    zremrangebyscore: jest.Mock;
  };

  beforeEach(async () => {
    query = jest.fn().mockResolvedValue([{ id: 'u1' }]);
    redis = {
      get: jest.fn().mockResolvedValue(null),
      mget: jest.fn().mockResolvedValue([]),
      eval: jest.fn().mockResolvedValue([1, '']),
      zrevrange: jest.fn().mockResolvedValue([]),
      zremrangebyscore: jest.fn().mockResolvedValue(0),
    };
    const mod = await Test.createTestingModule({
      providers: [
        PresenceService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: REDIS_CLIENT, useValue: redis },
      ],
    }).compile();
    service = mod.get(PresenceService);
  });

  describe('heartbeat', () => {
    const loc = { lat: 51.5, lng: -0.12 };

    it('marks online, joins the cell set and persists location on the first beat', async () => {
      redis.get.mockResolvedValue(null); // no previous cell
      const res = await service.heartbeat('u1', loc);

      const expected = fuzzLocation(loc, 10);
      expect(res.prevCellId).toBeNull();
      expect(res.lat).toBeCloseTo(expected.lat, 5);
      expect(res.lng).toBeCloseTo(expected.lng, 5);
      expect(redis.eval).toHaveBeenCalledWith(
        expect.any(String), 5, 'presence:user_cell:u1', 'presence:user:u1',
        'presence:last_seen:u1', 'presence:deleted:u1', `presence:cell:${res.cellId}`,
        'u1', res.cellId, expect.any(Number), 120, 30 * 24 * 60 * 60,
      );
      expect(query).toHaveBeenCalledTimes(1); // persistLocation ran (cell changed from null)
    });

    it('removes the user from the previous cell on a boundary crossing', async () => {
      redis.get.mockResolvedValue('old-cell'); // different from the new cell
      redis.eval.mockResolvedValueOnce([1, 'old-cell']);
      const res = await service.heartbeat('u1', loc);
      expect(res.prevCellId).toBe('old-cell');
      expect(redis.eval.mock.calls[0]?.[0]).toContain("redis.call('ZREM', 'presence:cell:' .. previous");

    });

    it('waits for canonical Postgres location persistence before completing the heartbeat', async () => {
      let resolvePersistence!: (value: unknown) => void;
      const persistence = new Promise<unknown>((resolve) => {
        resolvePersistence = resolve;
      });
      query.mockReturnValueOnce(persistence);

      let settled = false;
      const heartbeat = service.heartbeat('u1', loc).then(() => {
        settled = true;
      });

      await Promise.resolve();
      await Promise.resolve();

      expect(query).toHaveBeenCalledTimes(1);
      expect(redis.eval).not.toHaveBeenCalled();
      expect(settled).toBe(false);

      resolvePersistence([{ id: 'u1' }]);
      await heartbeat;

      expect(redis.eval).toHaveBeenCalledTimes(1);
      expect(settled).toBe(true);
    });

    it('denies a heartbeat when the account has disappeared', async () => {
      query.mockResolvedValueOnce([]);
      await expect(service.heartbeat('u1', loc)).rejects.toThrow('Presence account unavailable');
      expect(redis.eval).not.toHaveBeenCalled();
    });

    it('rejects when canonical location persistence fails instead of exposing stale coordinates', async () => {
      query.mockRejectedValueOnce(new Error('database unavailable'));

      await expect(service.heartbeat('u1', loc)).rejects.toThrow('database unavailable');
      expect(redis.eval).not.toHaveBeenCalled();
    });
  });

  describe('whichAreOnline', () => {
    it('returns the empty set for no candidates (no Redis call)', async () => {
      await expect(service.whichAreOnline([])).resolves.toEqual(new Set());
      expect(redis.mget).not.toHaveBeenCalled();
    });

    it('keeps only the ids whose presence key is "1"', async () => {
      redis.mget.mockResolvedValue(['1', null, '1']);
      const online = await service.whichAreOnline(['a', 'b', 'c']);
      expect(online).toEqual(new Set(['a', 'c']));
    });
  });

  describe('markOffline', () => {
    it('updates offline state atomically for a live account', async () => {
      await service.markOffline('u1');
      expect(redis.eval).toHaveBeenCalledWith(
        expect.stringContaining("redis.call('ZREM', 'presence:cell:' .. cell"),
        4, 'presence:user_cell:u1', 'presence:user:u1', 'presence:last_seen:u1', 'presence:deleted:u1',
        'u1', expect.any(Number), 30 * 24 * 60 * 60,
      );
    });

    it('avoids recreating last-seen state for a deleted account', async () => {
      query.mockResolvedValueOnce([]);
      await service.markOffline('u1');
      expect(redis.eval).not.toHaveBeenCalled();
    });
  });

  describe('lastSeenMap', () => {
    it('returns empty map for no candidates', async () => {
      await expect(service.lastSeenMap([])).resolves.toEqual(new Map());
      expect(redis.mget).not.toHaveBeenCalled();
    });

    it('maps epoch-ms strings to ISO and skips invalid values', async () => {
      const t = 1_700_000_000_000;
      redis.mget.mockResolvedValue([String(t), null, 'nope', '']);
      const map = await service.lastSeenMap(['a', 'b', 'c', 'd']);
      expect(map.size).toBe(1);
      expect(map.get('a')).toBe(new Date(t).toISOString());
    });
  });

  describe('usersInCell', () => {
    it('returns the cell ZSET newest-first', async () => {
      redis.zrevrange.mockResolvedValue(['a', 'b']);
      await expect(service.usersInCell('cell-x', 10)).resolves.toEqual(['a', 'b']);
      expect(redis.zrevrange).toHaveBeenCalledWith('presence:cell:cell-x', 0, 9);
    });
  });
});
