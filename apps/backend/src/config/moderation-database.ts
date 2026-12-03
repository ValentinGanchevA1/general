import { Injectable } from '@nestjs/common';
import { RestrictedDatabase } from './restricted-database';

@Injectable()
export class ModerationDatabase extends RestrictedDatabase {
  constructor() {
    super('MODERATION_DATABASE_URL', 'nexus_staging_moderation', 'moderation');
  }
}
