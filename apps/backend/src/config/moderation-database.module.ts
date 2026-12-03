import { Module } from '@nestjs/common';
import { ModerationDatabase } from './moderation-database';

@Module({
  providers: [ModerationDatabase],
  exports: [ModerationDatabase],
})
export class ModerationDatabaseModule {}
