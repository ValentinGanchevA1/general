import { DeletionChallengeService } from './deletion-challenge.service';
import { UgcTermsAcceptanceGuard } from '../auth/ugc-terms-acceptance.guard';
import { Module } from '@nestjs/common';
import { UsersService } from './users.service';
import { AccountDeletionWorker } from './account-deletion-worker';
import { AccountCleanupRunner } from './account-cleanup-runner';
import { UsersController } from './users.controller';
import { S3Service } from '../../common/s3.service';
import { AuthModule } from '../auth/auth.module';
import { PresenceModule } from '../presence/presence.module';
import { MessagingModule } from '../messaging/messaging.module';
import { BlocksModule } from '../blocks/blocks.module';

import { UgcTermsAcceptanceGuard } from '../auth/ugc-terms-acceptance.guard';

@Module({
  imports: [AuthModule, PresenceModule, MessagingModule, BlocksModule],
  providers: [UgcTermsAcceptanceGuard, UsersService, S3Service, AccountDeletionWorker, AccountCleanupRunner, DeletionChallengeService],
  controllers: [UsersController],
  exports: [UsersService],
})
export class UsersModule {}
