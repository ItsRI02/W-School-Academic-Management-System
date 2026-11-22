import { Module } from '@nestjs/common';

import { NotificationsModule } from '../notifications/notifications.module';
import { BackgroundWorkerService } from './background-worker.service';
import { TeacherWeeklyReportsController } from './teacher-weekly-reports.controller';
import { WeeklyReportIntegrationsService } from './weekly-report-integrations.service';
import { WeeklyReportRemindersService } from './weekly-report-reminders.service';
import { WeeklyReportsController } from './weekly-reports.controller';
import { WeeklyReportsService } from './weekly-reports.service';

@Module({
  imports: [NotificationsModule],
  controllers: [TeacherWeeklyReportsController, WeeklyReportsController],
  providers: [
    BackgroundWorkerService,
    WeeklyReportsService,
    WeeklyReportRemindersService,
    WeeklyReportIntegrationsService,
  ],
  exports: [
    BackgroundWorkerService,
    WeeklyReportsService,
    WeeklyReportRemindersService,
  ],
})
export class WeeklyReportsModule {}
