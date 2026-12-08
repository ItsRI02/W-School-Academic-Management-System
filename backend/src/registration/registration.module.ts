import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { RegistrationController } from './registration.controller';
import { RegistrationService } from './registration.service';
import { ReviewController } from './review.controller';
import { ReviewService } from './review.service';
import { ManagementService } from './management.service';
import { ManagementController } from './management.controller';
@Module({
  imports: [NotificationsModule],
  controllers: [RegistrationController, ReviewController, ManagementController],
  providers: [RegistrationService, ReviewService, ManagementService],
})
export class RegistrationModule {}
