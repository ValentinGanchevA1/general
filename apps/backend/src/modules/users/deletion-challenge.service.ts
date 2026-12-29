import { Inject, Injectable, ServiceUnavailableException, UnauthorizedException, HttpException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type Redis from 'ioredis';
import type { IssueDeletionChallengeResponse } from '@g88/shared';
import { randomInt, randomUUID } from 'node:crypto';
import { REDIS_CLIENT } from '../../config/redis.provider';
import { PasswordResetMailer } from '../auth/password-reset-mailer';

type Account = { email: string; auth_version: number };
const ISSUE = `
if redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
local n = tonumber(redis.call('GET', KEYS[3]) or '0')
if n >= 5 then return 0 end
if redis.call('INCR', KEYS[3]) == 1 then redis.call('EXPIRE', KEYS[3], 3600) end
redis.call('SET', KEYS[2], '1', 'EX', 60)
redis.call('DEL', KEYS[1])
redis.call('HSET', KEYS[1], 'id', ARGV[1], 'digest', ARGV[2], 'epoch', ARGV[3], 'attempts', '0', 'ready', '0')
redis.call('EXPIRE', KEYS[1], 300)
return 1
`;
const CONSUME = `
if redis.call('HGET', KEYS[1], 'id') ~= ARGV[1] or redis.call('HGET', KEYS[1], 'epoch') ~= ARGV[3] then return 0 end
if redis.call('HGET', KEYS[1], 'ready') ~= '1' then return 0 end
local attempts = tonumber(redis.call('HGET', KEYS[1], 'attempts') or '5')
if attempts >= 5 then return 0 end
if redis.call('HGET', KEYS[1], 'digest') ~= ARGV[2] then
  redis.call('HINCRBY', KEYS[1], 'attempts', 1)
  return 0
end
redis.call('DEL', KEYS[1])
return 1
`;

@Injectable()
export class DeletionChallengeService {
  constructor(@InjectDataSource() private readonly db: DataSource,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
    private readonly mailer: PasswordResetMailer) {}

  private keys(userId: string): string[] {
    const prefix = 'account:delete:{' + userId + '}';
    return [prefix+':challenge',prefix+':cooldown',prefix+':rate'];
  }

  private async account(userId: string): Promise<Account> {
    const [row] = await this.db.query<Account[]>(
      'SELECT email, auth_version FROM users WHERE id=$1 AND deleted_at IS NULL AND password_hash IS NULL AND email_verified_at IS NOT NULL AND email IS NOT NULL', [userId]);
    if (!row) throw new UnauthorizedException({code:'account.recent_auth_required',message:'Verified email authentication required.'});
    return row;
  }

  async issue(userId: string): Promise<IssueDeletionChallengeResponse> {
    this.mailer.assertConfigured();
    const account = await this.account(userId);
    const id = randomUUID();
    const code = String(randomInt(0,100_000_000)).padStart(8,'0');
    const digest = await this.mailer.challengeDigest('account-delete:'+userId+':'+account.auth_version+':'+id, code);
    const keys = this.keys(userId);
    const result = await this.redis.eval(ISSUE,3,...keys,id,digest,String(account.auth_version));
    if (result !== 1) throw new HttpException('Deletion challenge rate limit reached',429);
    try {
      await this.mailer.send(account.email,code,'account-deletion');
    } catch {
      await this.redis.eval("if redis.call('HGET',KEYS[1],'id')==ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",1,keys[0]!,id);
      throw new ServiceUnavailableException('Deletion email delivery unavailable');
    }
    const ready = await this.redis.eval("if redis.call('HGET',KEYS[1],'id')==ARGV[1] then redis.call('HSET',KEYS[1],'ready','1'); return 1 end return 0",1,keys[0]!,id);
    if (ready !== 1) throw new ServiceUnavailableException('Deletion challenge unavailable');
    return {challengeId:id,expiresIn:300};
  }

  async consume(userId: string, epoch: number, id: string, code: string): Promise<boolean> {
    const account = await this.account(userId);
    if (account.auth_version !== epoch || !/^\d{8}$/.test(code)) return false;
    const digest = await this.mailer.challengeDigest('account-delete:'+userId+':'+epoch+':'+id, code);
    return await this.redis.eval(CONSUME,1,this.keys(userId)[0]!,id,digest,String(epoch)) === 1;
  }
}
