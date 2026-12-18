import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import * as h3 from 'h3-js';

import { NotificationsService } from './notifications.service';

const mockSend = jest.fn();
jest.mock('firebase-admin/app', () => ({ initializeApp: jest.fn(() => ({})), cert: jest.fn(() => ({})) }));
jest.mock('firebase-admin/messaging', () => ({ getMessaging: jest.fn(() => ({ sendEachForMulticast: mockSend })) }));

const CELL = h3.latLngToCell(51.5, -0.12, 7);

describe('NotificationsService', () => {
  let service: NotificationsService;
  let query: jest.Mock;

  beforeEach(async () => {
    mockSend.mockReset().mockResolvedValue({ failureCount: 0, responses: [] });
    delete process.env.FIREBASE_CREDENTIALS; // dev: FCM disabled -> sendMulticast no-ops
    query = jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('notification_frequency_caps')) return Promise.resolve([{ allowed: true }]);
      return Promise.resolve([]);
    });
    const mod = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
      ],
    }).compile();
    service = mod.get(NotificationsService);
  });

  it('registerToken upserts the device token', async () => {
    await service.registerToken('u1', 'tok', 'ios');
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0]![0]).toContain('INSERT INTO device_tokens');
    expect(query.mock.calls[0]![1]).toEqual(['u1', 'ios', 'tok']);
  });

  it('notifyWave checks preferences and durable cap then no-ops when the user has no devices', async () => {
    await expect(
      service.notifyWave('u1', { id: 'me', displayName: 'Me' }, 'map'),
    ).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(3); // preference + durable cap + getTokens
    const capCall = query.mock.calls.find(([sql]) => String(sql).includes('notification_frequency_caps'));
    expect(capCall?.[1]).toEqual(['u1', 'waves', expect.any(Number), 12, 7200]);
  });

  it('notifyWave skips entirely when the channel is opted out', async () => {
    query.mockResolvedValueOnce([{ enabled: false }]); // preference: waves disabled
    await service.notifyWave('u1', { id: 'me', displayName: 'Me' }, 'map');
    expect(query).toHaveBeenCalledTimes(1); // preference lookup only — no cap/getTokens/send
    expect(query.mock.calls.some(([sql]) => String(sql).includes('notification_frequency_caps'))).toBe(false);
  });

  it('stops before token lookup when the durable frequency cap is exhausted', async () => {
    query = jest.fn().mockImplementation((sql: string) => {
      if (sql.includes('notification_frequency_caps')) return Promise.resolve([{ allowed: false }]);
      return Promise.resolve([]);
    });
    const mod = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
      ],
    }).compile();
    const cappedService = mod.get(NotificationsService);

    await cappedService.notifyWave('u1', { id: 'me', displayName: 'Me' }, 'map');
    expect(query).toHaveBeenCalledTimes(2); // preference + cap only
    expect(query.mock.calls[1]?.[0]).toContain('ON CONFLICT (user_id, channel, window_bucket)');
    expect(query.mock.calls[1]?.[0]).toContain('LEAST(notification_frequency_caps.send_count + 1, $4 + 1)');
  });

  describe('preferences', () => {
    it('getPreferences defaults every channel to on, applying opt-out rows', async () => {
      query.mockResolvedValueOnce([{ channel: 'gifts', enabled: false }]);
      const prefs = await service.getPreferences('u1');
      expect(prefs.waves).toBe(true);
      expect(prefs.gifts).toBe(false);
      expect(prefs.digest).toBe(true);
    });

    it('setPreferences upserts known channels and ignores junk', async () => {
      query.mockResolvedValue([]);
      await service.setPreferences('u1', { waves: false, bogus: true } as never);
      const upserts = query.mock.calls.filter((c) => String(c[0]).includes('INSERT INTO notification_preferences'));
      expect(upserts).toHaveLength(1); // only the valid 'waves' channel
      expect(upserts[0]![1]).toEqual(['u1', 'waves', false]);
    });
  });

  describe('runDigest', () => {
    it('processes only users with activity and keeps the daily cap durable', async () => {
      query.mockResolvedValueOnce([
        { user_id: 'a', waves: '2', gifts: '1' }, // has activity -> cap/token lookup
        { user_id: 'b', waves: '0', gifts: '0' }, // no activity -> skip
      ]);
      const res = await service.runDigest();
      expect(res.candidates).toBe(2);
      const capCall = query.mock.calls.find(([sql]) => String(sql).includes('notification_frequency_caps'));
      expect(capCall?.[1]).toEqual(['a', 'digest', expect.any(Number), 1, 172800]);
    });
  });

  describe('final chat push authorization', () => {
    beforeEach(() => {
      process.env.FIREBASE_CREDENTIALS = Buffer.from('{}').toString('base64');
    });
    afterEach(() => { delete process.env.FIREBASE_CREDENTIALS; });

    it('sends only tokens returned by the final authorized snapshot, without sender name or preview', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ allowed: true }])
        .mockResolvedValueOnce([{ token: 'current-token' }]);
      await service.notifyMessageFrom('u1', 'sender', 'private message', 'c1');
      expect(query).toHaveBeenCalledTimes(3);
      const [sql, params] = query.mock.calls[2]!;
      expect(sql).toContain('a.blocked_pair = false');
      expect(sql).toContain('$2 = ANY(a.participant_ids)');
      expect(sql).toContain('$3 = ANY(a.participant_ids)');
      expect(sql).toContain("np.channel = 'messages'");
      expect(params).toEqual(['c1', 'sender', 'u1']);
      expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ tokens: ['current-token'] }));
      expect(query.mock.invocationCallOrder[2]).toBeLessThan(mockSend.mock.invocationCallOrder[0]!);
      expect(JSON.stringify(mockSend.mock.calls)).not.toContain('private message');
    });

    it('does not send after membership, block, opt-out or token ownership is revoked', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ allowed: true }]).mockResolvedValueOnce([]);
      await service.notifyMessageFrom('u1', 'sender', 'private message', 'c1');
      expect(query).toHaveBeenCalledTimes(3);
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('fails closed when the final authorization query rejects', async () => {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ allowed: true }]).mockRejectedValueOnce(new Error('database unavailable'));
      await expect(service.notifyMessageFrom('u1', 'sender', 'private message', 'c1')).resolves.toBeUndefined();
      expect(mockSend).not.toHaveBeenCalled();
    });

    it('does not send to the sender or bypass a disabled preference', async () => {
      await service.notifyMessageFrom('sender', 'sender', 'private message', 'c1');
      expect(query).not.toHaveBeenCalled();
      query.mockResolvedValueOnce([{ enabled: false }]);
      await service.notifyMessageFrom('u1', 'sender', 'private message', 'c1');
      expect(query).toHaveBeenCalledTimes(1);
      expect(mockSend).not.toHaveBeenCalled();
    });
  });

  describe('notifyGeofenceMatch', () => {
    it('returns immediately when the alert has no location', async () => {
      await service.notifyGeofenceMatch(null, 'author', 'general', 'body');
      expect(query).not.toHaveBeenCalled();
    });

    it('queries candidate geofences excluding the author and confirms the disk', async () => {
      query
        .mockResolvedValueOnce([{ user_id: 'r1', center_h3_r7: CELL, radius_rings: 1 }]) // geofences
        .mockResolvedValueOnce([]); // preference lookup for r1
      await service.notifyGeofenceMatch(CELL, 'author', 'general', 'Heads up');
      const [sql, params] = query.mock.calls[0]!;
      expect(sql).toContain('FROM geofences');
      expect(params[0]).toBe('author'); // author excluded
      expect(query.mock.calls.some(([capSql]) => String(capSql).includes('notification_frequency_caps'))).toBe(true);
    });
  });
  it('rechecks exclusive token ownership after provider initialization for generic push', async () => {
    process.env.FIREBASE_CREDENTIALS = Buffer.from('{}').toString('base64');
    try {
      query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ allowed: true }])
        .mockResolvedValueOnce([{ token: 'previously-exclusive' }]).mockResolvedValueOnce([]);
      await service.notifyWave('u1', { id: 'sender', displayName: 'Fixture' }, 'map');
      expect(query).toHaveBeenCalledTimes(4);
      expect(query.mock.calls[3]?.[0]).toContain('other.user_id <> dt.user_id');
      expect(mockSend).not.toHaveBeenCalled();
    } finally { delete process.env.FIREBASE_CREDENTIALS; }
  });

});
