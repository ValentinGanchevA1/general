import { Injectable } from '@nestjs/common';
import { RestrictedDatabase } from './restricted-database';

@Injectable()
export class BillingDatabase extends RestrictedDatabase {
  constructor() {
    super('BILLING_DATABASE_URL', 'nexus_staging_billing', 'subscription');
  }
}
