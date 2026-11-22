import { Module } from '@nestjs/common';

import { EmailTransport } from './email.transport';
import { GmailClient } from './gmail.client';
import { NotificationsService } from './notifications.service';

@Module({
  providers: [GmailClient, EmailTransport, NotificationsService],
  exports: [GmailClient, EmailTransport, NotificationsService],
})
export class NotificationsModule {}
