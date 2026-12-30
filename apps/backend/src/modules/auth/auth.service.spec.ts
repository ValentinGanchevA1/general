import 'reflect-metadata';
import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import { validate } from 'class-validator';
import { RegisterDto } from './dto';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { getDataSourceToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';

import { AuthService } from './auth.service';

const mockJwt = {
  sign: jest.fn(() => 'access-token'),
  decode: jest.fn(() => ({ exp: 9_999_999_999 })),
};

describe('AuthService', () => {
  let service: AuthService;
  let db: { query: jest.Mock };

  beforeEach(async () => {
    db = { query: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getDataSourceToken(), useValue: db },
        { provide: JwtService, useValue: mockJwt },
      ],
    }).compile();
    service = module.get(AuthService);
  });

  describe('me()', () => {
    it('throws UnauthorizedException when user not found', async () => {
      db.query.mockResolvedValueOnce([]);
      await expect(service.me('no-such-id')).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('login()', () => {
    it('throws UnauthorizedException when email does not exist', async () => {
      db.query.mockResolvedValueOnce([]);
      await expect(service.login('ghost@x.com', 'pw')).rejects.toBeInstanceOf(UnauthorizedException);
    });

    it('throws UnauthorizedException when password is wrong', async () => {
      // Return a user row with a bcrypt hash that won't match 'wrong-pw'
      db.query.mockResolvedValueOnce([{
        id: 'u1',
        email: 'a@b.com',
        // bcrypt hash of 'correct-pw' — 'wrong-pw' will not match
        password_hash: '$2a$12$invalidhashpaddinginvalidhashpaddinginvalidhashXXXXXXX',
        display_name: 'Alice',
        avatar_url: null,
        verification_level: 'none',
      }]);
      await expect(service.login('a@b.com', 'wrong-pw')).rejects.toBeInstanceOf(UnauthorizedException);
    });
  });

  describe('register()', () => {
    it('rejects passwords that bcrypt would truncate before a database write', async () => {
      await expect(service.register('person@example.com', '😀'.repeat(19), 'Name', '1990-01-01')).rejects.toBeInstanceOf(BadRequestException);
      expect(db.query).not.toHaveBeenCalled();
    });

    it('validates UTF-8 boundaries without imposing new composition rules', async () => {
      const dto = (password: string): RegisterDto => Object.assign(new RegisterDto(), { email: 'person@example.com', displayName: 'Name', password });
      expect(await validate(dto('😀'.repeat(18)))).toEqual([]);
      expect(await validate(dto('password'))).toEqual([]);
      expect((await validate(dto('😀'.repeat(19)))).map((error) => error.property)).toContain('password');
    });
    it('throws ConflictException when email unique constraint fails (23505)', async () => {
      // register() is INSERT-only; concurrent/taken email surfaces as Postgres unique_violation.
      const err = Object.assign(
        new QueryFailedError('INSERT', [], new Error('duplicate key value violates unique constraint')),
        { code: '23505' },
      );
      db.query.mockRejectedValueOnce(err);
      await expect(service.register('taken@x.com', 'pw', 'Name')).rejects.toBeInstanceOf(
        ConflictException,
      );
    });
  });
});

describe('AuthService refresh version boundary', () => {
  it('rejects an in-flight refresh from the version before password reset', async () => {
    const db = { query: jest.fn().mockResolvedValueOnce([{ user_id: 'u1', family: 'f1', auth_version: 0 }]).mockResolvedValueOnce([{ id: 'u1', email: 'person@example.com', auth_version: 1 }]) };
    const service = new AuthService(db as unknown as import('typeorm').DataSource, mockJwt as unknown as JwtService);
    await expect(service.refresh('old-refresh')).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.query).toHaveBeenCalledTimes(2);
  });
});

describe('AuthService access-token version', () => {
  it('signs the current credential version after successful refresh rotation', async () => {
    const db = { query: jest.fn()
      .mockResolvedValueOnce([{ id: 'r1', user_id: 'u1', family: 'f1', auth_version: 3 }])
      .mockResolvedValueOnce([{ id: 'u1', email: 'person@example.com', auth_version: 3 }])
      .mockResolvedValueOnce([{ id: 'r2' }]) };
    const service = new AuthService(db as unknown as import('typeorm').DataSource, mockJwt as unknown as JwtService);
    await expect(service.refresh('current-refresh')).resolves.toMatchObject({ accessToken: 'access-token' });
    expect(mockJwt.sign).toHaveBeenLastCalledWith({
      sub: 'u1', email: 'person@example.com', auth_version: 3,
    });
  });
});
