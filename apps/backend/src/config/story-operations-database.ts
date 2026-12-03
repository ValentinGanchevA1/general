import { Injectable } from '@nestjs/common';
import { RestrictedDatabase } from './restricted-database';

@Injectable()
export class StoryOperationsDatabase extends RestrictedDatabase {
  constructor() {
    super('STORY_OPERATIONS_DATABASE_URL', 'nexus_staging_story_operations', 'story');
  }
}
