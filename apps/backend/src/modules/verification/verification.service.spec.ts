import { Test } from '@nestjs/testing';
import { DataSource, QueryFailedError } from 'typeorm';
import { getDataSourceToken } from '@nestjs/typeorm';
import {
  BadRequestException,
  Logger,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';

import { Twilio } from 'twilio';
import { VerificationService } from './verification.service';
import { UsersService } from '../users/users.service';
import { REDIS_CLIENT } from '../../config/redis.provider';

const mockTwilioCreate = jest.fn();
const mockTwilioCheck = jest.fn();

jest.mock('twilio', () => ({
  Twilio: jest.fn().mockImplementation(() => ({
    verify: { v2: { services: () => ({
      verifications: { create: mockTwilioCreate },
      verificationChecks: { create: mockTwilioCheck },
    }) } },
  })),
}));

const ORIGINAL_ENV = process.env;

describe('VerificationService', () => {
  let service: VerificationService;
  let query: jest.Mock;
  let getProfile: jest.Mock;
  let redis: { get: jest.Mock; setex: jest.Mock; del: jest.Mock };

  beforeEach(async () => {
    // Dev mode: no Twilio creds, not production -> fixed dev code path.
    process.env = { ...ORIGINAL_ENV, NODE_ENV: 'test' };
    delete process.env.TWILIO_ACCOUNT_SID;
    delete process.env.TWILIO_AUTH_TOKEN;
    delete process.env.TWILIO_VERIFY_SERVICE_SID;
    delete process.env.DEV_OTP_CODE;
    delete process.env.ALLOW_DEV_EMAIL_OTP;
    delete process.env.ALLOW_DEV_PHONE_OTP;

    mockTwilioCreate.mockReset();
    mockTwilioCheck.mockReset();
    query = jest.fn().mockResolvedValue([]);
    getProfile = jest.fn().mockResolvedValue({ id: 'u1', verificationLevel: 'phone' });
    redis = {
      get: jest.fn().mockResolvedValue(null),
      setex: jest.fn().mockResolvedValue('OK'),
      del: jest.fn().mockResolvedValue(1),
    };
    const mod = await Test.createTestingModule({
      providers: [
        VerificationService,
        { provide: getDataSourceToken(), useValue: { query } as unknown as DataSource },
        { provide: UsersService, useValue: { getProfile } },
        { provide: REDIS_CLIENT, useValue: redis },
      ],
    }).compile();
    service = mod.get(VerificationService);
  });

  afterEach(() => {
    process.env = ORIGINAL_ENV;
  });

  describe('getLadderStatus', () => {
    it('throws when user is missing', async () => {
      query.mockResolvedValueOnce([]);
      await expect(service.getLadderStatus('ghost')).rejects.toBeInstanceOf(NotFoundException);
    });

    it('points to email when level is none', async () => {
      query.mockResolvedValueOnce([
        {
          verification_level: 'none',
          id_verification_status: 'none',
          email: 'a@b.co',
          phone: null,
        },
      ]);
      const s = await service.getLadderStatus('u1');
      expect(s.nextStep).toBe('email');
      expect(s.canStartEmail).toBe(true);
      expect(s.canStartPhone).toBe(true);
      expect(s.canStartId).toBe(true);
    });

    it('points to phone after email', async () => {
      query.mockResolvedValueOnce([
        {
          verification_level: 'email',
          id_verification_status: 'none',
          email: 'a@b.co',
          phone: null,
        },
      ]);
      const s = await service.getLadderStatus('u1');
      expect(s.nextStep).toBe('phone');
      expect(s.canStartEmail).toBe(false);
    });

    it('points to id after phone; selfie is not a step', async () => {
      query.mockResolvedValueOnce([
        {
          verification_level: 'phone',
          id_verification_status: 'none',
          email: 'a@b.co',
          phone: '+1555',
        },
      ]);
      const s = await service.getLadderStatus('u1');
      expect(s.nextStep).toBe('id');
      expect(s.canStartId).toBe(true);
    });

    it('blocks id start while pending', async () => {
      query.mockResolvedValueOnce([
        {
          verification_level: 'phone',
          id_verification_status: 'pending',
          email: 'a@b.co',
          phone: '+1555',
        },
      ]);
      const s = await service.getLadderStatus('u1');
      expect(s.nextStep).toBeNull();
      expect(s.canStartId).toBe(false);
      expect(s.message).toMatch(/review/i);
    });

    it('is complete when id verified', async () => {
      query.mockResolvedValueOnce([
        {
          verification_level: 'id',
          id_verification_status: 'verified',
          email: 'a@b.co',
          phone: '+1555',
        },
      ]);
      const s = await service.getLadderStatus('u1');
      expect(s.nextStep).toBeNull();
      expect(s.canStartId).toBe(false);
      expect(s.message).toMatch(/verified/i);
    });
  });

  describe('startPhone', () => {
    it('returns the dev channel and stores Redis OTP when Twilio is not configured (non-prod)', async () => {
      await expect(service.startPhone('u1', '+15550001111')).resolves.toEqual({
        sent: true,
        channel: 'dev',
      });
      expect(redis.setex).toHaveBeenCalledWith('verify:phone:+15550001111', 600, '000000');
    });

    it('fails closed in production without SMS delivery and does not store an OTP', async () => {
      process.env.NODE_ENV = 'production';
      await expect(service.startPhone('u1', '+15550001111')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(redis.setex).not.toHaveBeenCalled();
    });

  });

  describe('checkPhone', () => {
    it('rejects an incorrect code without writing', async () => {
      await expect(service.checkPhone('u1', '+1555', '999999')).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(query).not.toHaveBeenCalled();
    });

    it('promotes the ladder and returns the profile on the correct dev code', async () => {
      const res = await service.checkPhone('u1', '+1555', '000000');
      expect(query).toHaveBeenCalledTimes(1);
      expect(query.mock.calls[0]![0]).toContain('verification_level');
      expect(getProfile).toHaveBeenCalledWith('u1');
      expect(res).toMatchObject({ id: 'u1' });
    });

    it('accepts Redis-stored OTP and clears the key', async () => {
      redis.get.mockResolvedValueOnce('654321');
      const res = await service.checkPhone('u1', '+15550001111', '654321');
      expect(redis.get).toHaveBeenCalledWith('verify:phone:+15550001111');
      expect(redis.del).toHaveBeenCalledWith('verify:phone:+15550001111');
      expect(res).toMatchObject({ id: 'u1' });
    });

    it('maps a unique-violation to phone_taken', async () => {
      const err = new QueryFailedError('q', undefined, new Error('dup'));
      (err as unknown as { code: string }).code = '23505';
      query.mockRejectedValueOnce(err);
      await expect(service.checkPhone('u1', '+1555', '000000')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rejects fixed DEV code in production without ALLOW_DEV_PHONE_OTP', async () => {
      process.env.NODE_ENV = 'production';
      redis.get.mockResolvedValueOnce(null);
      await expect(service.checkPhone('u1', '+1555', '000000')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });

    it('rejects DEV code in production even when ALLOW_DEV_PHONE_OTP=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOW_DEV_PHONE_OTP = 'true';
      redis.get.mockResolvedValueOnce(null);
      await expect(service.checkPhone('u1', '+1555', '000000')).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
    });
  });

  describe('startEmail', () => {
    it('returns dev channel and stores Redis OTP when Twilio is off', async () => {
      query.mockResolvedValueOnce([{ email: 'a@b.co', verification_level: 'none', email_verified_at: null }]);
      const res = await service.startEmail('u1');
      expect(res).toEqual({
        sent: true,
        channel: 'dev',
        maskedEmail: 'a***@b.co',
      });
      expect(redis.setex).toHaveBeenCalled();
      const [key, ttl, code] = redis.setex.mock.calls[0]!;
      expect(key).toBe('verify:email:u1');
      expect(ttl).toBe(600);
      expect(code).toBe('000000');
    });

    it('fails closed in production without email delivery and does not store an OTP', async () => {
      process.env.NODE_ENV = 'production';
      query.mockResolvedValueOnce([{ email: 'a@b.co', verification_level: 'none', email_verified_at: null }]);
      await expect(service.startEmail('u1')).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(redis.setex).not.toHaveBeenCalled();
    });

    it('no-ops when already email-verified', async () => {
      // Service gates on email_verified_at (not ladder level alone).
      query.mockResolvedValueOnce([
        { email: 'a@b.co', verification_level: 'email', email_verified_at: '2026-01-01T00:00:00.000Z' },
      ]);
      const res = await service.startEmail('u1');
      expect(res.sent).toBe(true);
      expect(redis.setex).not.toHaveBeenCalled();
    });
  });

  describe('Twilio email provider (isolated mock)', () => {
    beforeEach(() => {
      process.env.NODE_ENV = 'production';
      process.env.TWILIO_ACCOUNT_SID = 'fixture-account';
      process.env.TWILIO_AUTH_TOKEN = 'fixture-token';
      process.env.TWILIO_VERIFY_SERVICE_SID = 'fixture-service';
      query.mockResolvedValueOnce([{ email: 'fixture@example.invalid', verification_level: 'none', email_verified_at: null }]);
    });

    it('fails closed when the provider constructor throws before delivery', async () => {
      const constructor = Twilio as unknown as jest.Mock;
      constructor.mockImplementationOnce(() => { throw new Error('fixture-token initialization detail'); });
      await expect(service.startEmail('fixture-user')).rejects.toMatchObject({
        status: 503,
        response: { code: 'verification.unavailable' },
      });
      expect(mockTwilioCreate).not.toHaveBeenCalled();
      expect(redis.setex).not.toHaveBeenCalled();
    });

    it('returns the email channel when the provider accepts the request', async () => {
      mockTwilioCreate.mockResolvedValueOnce({ status: 'pending' });
      await expect(service.startEmail('fixture-user')).resolves.toMatchObject({ sent: true, channel: 'email' });
      expect(mockTwilioCreate).toHaveBeenCalledWith({ to: 'fixture@example.invalid', channel: 'email' });
      expect(redis.setex).not.toHaveBeenCalled();
    });

    it('returns a generic 503 without leaking provider exception details or issuing an OTP', async () => {
      const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      try {
        mockTwilioCreate.mockRejectedValueOnce(new Error('fixture@example.invalid fixture-user fixture-token OTP=123456'));
        await expect(service.startEmail('fixture-user')).rejects.toMatchObject({
          status: 503,
          response: { code: 'verification.unavailable', message: 'Email verification is temporarily unavailable' },
        });
        expect(mockTwilioCreate).toHaveBeenCalledTimes(1);
        expect(redis.setex).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledWith('[verify] Email verification provider failed');
        const captured = JSON.stringify([warn.mock.calls, error.mock.calls, log.mock.calls]);
        for (const secret of ['fixture@example.invalid', 'fixture-user', 'fixture-token', '123456']) {
          expect(captured).not.toContain(secret);
        }
      } finally {
        warn.mockRestore();
        error.mockRestore();
        log.mockRestore();
      }
    });
  });

  describe('public verification boundary', () => {
    it.each([undefined, 'staging', 'production', 'unexpected', 'development'])(
      'denies fallback when NODE_ENV is %s without explicit local enablement',
      async (env) => {
        if (env === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = env;
        delete process.env.ALLOW_DEV_VERIFICATION;
        query.mockResolvedValueOnce([{ email: 'fixture@example.invalid', verification_level: 'none', email_verified_at: null }]);
        await expect(service.startEmail('u1')).rejects.toMatchObject({
          response: { code: 'verification.unavailable' },
        });
        expect(redis.setex).not.toHaveBeenCalled();
      },
    );

    it('never accepts a previously stored development email OTP in production', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOW_DEV_VERIFICATION = 'true';
      query.mockResolvedValueOnce([{ email: 'fixture@example.invalid', verification_level: 'none', email_verified_at: null }]);
      redis.get.mockResolvedValueOnce('123456');
      await expect(service.checkEmail('u1', '123456')).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(redis.get).not.toHaveBeenCalled();
      expect(query).toHaveBeenCalledTimes(1);
    });

    it('never accepts a previously stored development phone OTP in production', async () => {
      process.env.NODE_ENV = 'production';
      redis.get.mockResolvedValueOnce('123456');
      await expect(service.checkPhone('u1', '+15550001111', '123456')).rejects.toBeInstanceOf(ServiceUnavailableException);
      expect(redis.get).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    });

    it('does not advertise a dev channel for an already verified production account', async () => {
      process.env.NODE_ENV = 'production';
      query.mockResolvedValueOnce([{ email: 'fixture@example.invalid', verification_level: 'email', email_verified_at: '2026-01-01' }]);
      await expect(service.startEmail('u1')).resolves.toMatchObject({ channel: 'email' });
      expect(redis.setex).not.toHaveBeenCalled();
    });
  });

  describe('checkEmail', () => {
    it('accepts Redis-stored OTP and promotes to email', async () => {
      query
        .mockResolvedValueOnce([{ email: 'a@b.co', verification_level: 'none', email_verified_at: null }])
        .mockResolvedValueOnce([]);
      redis.get.mockResolvedValueOnce('123456');
      getProfile.mockResolvedValueOnce({ id: 'u1', verificationLevel: 'email' });
      const res = await service.checkEmail('u1', '123456');
      expect(query.mock.calls[1]![0]).toContain('verification_level');
      expect(redis.del).toHaveBeenCalledWith('verify:email:u1');
      expect(res).toMatchObject({ id: 'u1' });
    });

    it('accepts DEV code outside production even without Redis', async () => {
      query
        .mockResolvedValueOnce([{ email: 'a@b.co', verification_level: 'none', email_verified_at: null }])
        .mockResolvedValueOnce([]);
      redis.get.mockResolvedValueOnce(null);
      getProfile.mockResolvedValueOnce({ id: 'u1', verificationLevel: 'email' });
      await expect(service.checkEmail('u1', '000000')).resolves.toMatchObject({ id: 'u1' });
    });

    it('rejects DEV email code in production even when ALLOW_DEV_EMAIL_OTP=true', async () => {
      process.env.NODE_ENV = 'production';
      process.env.ALLOW_DEV_EMAIL_OTP = 'true';
      query.mockResolvedValueOnce([{ email: 'a@b.co', verification_level: 'none', email_verified_at: null }]);
      redis.get.mockResolvedValueOnce(null);
      await expect(service.checkEmail('u1', '000000')).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('rejects wrong code', async () => {
      query.mockResolvedValueOnce([{ email: 'a@b.co', verification_level: 'none', email_verified_at: null }]);
      redis.get.mockResolvedValueOnce('111111');
      await expect(service.checkEmail('u1', '999999')).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });
  });
});
