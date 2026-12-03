import { Injectable } from '@nestjs/common';
import { RestrictedDatabase } from './restricted-database';

@Injectable()
export class AnalyticsPrivacyDatabase extends RestrictedDatabase {
  constructor() {
    super('ANALYTICS_PRIVACY_DATABASE_URL', 'nexus_staging_analytics_privacy', 'analytics_privacy');
  }
}
