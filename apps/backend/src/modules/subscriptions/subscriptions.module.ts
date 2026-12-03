import { Module } from '@nestjs/common';
import { BillingDatabase } from '../../config/billing-database';

import { SubscriptionsController } from './subscriptions.controller';
import { SubscriptionsService } from './subscriptions.service';

@Module({
  controllers: [SubscriptionsController],
  providers: [SubscriptionsService, BillingDatabase],
})
export class SubscriptionsModule {}
