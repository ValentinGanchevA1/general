import { ModerationDatabaseModule } from '../../config/moderation-database.module';
import { Module } from '@nestjs/common';
import { ContentReportsService } from './content-reports.service';
import { AdminContentReportsController, ContentReportsController } from './content-reports.controller';

@Module({
  imports: [ModerationDatabaseModule],
  controllers: [ContentReportsController, AdminContentReportsController],
  providers: [ContentReportsService],
})
export class ContentReportsModule {}
