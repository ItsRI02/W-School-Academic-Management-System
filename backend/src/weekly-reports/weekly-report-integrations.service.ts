import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';

import { academyTimezone } from '../common/academy-time.util';
import { academyWeekStartDay } from '../common/business-rules.util';
import {
  currentWeekStart,
  weeklyReportDeadlineDay,
  weeklyReportDeadlineDisplayTime,
  weeklyReportOverdueReminder,
  weeklyReportReminderDaysBefore,
  weeklyReportReminderTime,
  weeklyReportWindow,
} from '../common/weekly-report-rules.util';
import { emailConfig } from '../notifications/email.config';
import {
  NOTIFICATION_TYPES,
  renderEmail,
} from '../notifications/email.templates';
import { classifyGmailError } from '../notifications/email.errors';
import { EmailTransport } from '../notifications/email.transport';
import { NotificationsService } from '../notifications/notifications.service';
import { BackgroundWorkerService } from './background-worker.service';

/**
 * What SUPER_ADMIN sees and can do about the two integrations. Read-only for the
 * settings themselves: they are deployment configuration (environment variables),
 * changed where the deployment's secrets are managed — not from a browser.
 */
@Injectable()
export class WeeklyReportIntegrationsService {
  constructor(
    private readonly notifications: NotificationsService,
    private readonly transport: EmailTransport,
    private readonly worker: BackgroundWorkerService,
  ) {}

  async status() {
    // A malformed setting (e.g. EMAIL_REDIRECT_ALL_TO) blocks every send; here it
    // is reported as the problem instead of failing the whole panel. The message
    // names a variable and its value, never a credential.
    let email: ReturnType<typeof emailConfig> | null = null;
    let configError: string | null = null;
    try {
      email = emailConfig();
    } catch (error) {
      configError = error instanceof Error ? error.message : String(error);
    }
    const window = weeklyReportWindow(currentWeekStart());

    const [emailCounts, emailProblems, emailRecent] = await Promise.all([
      this.notifications.counts(),
      this.notifications.listProblems(),
      this.notifications.listRecentlySent(),
    ]);

    return {
      // Only names, flags and counts below — no key, token or password.
      calendar: {
        timezone: academyTimezone(),
        weekStartDay: academyWeekStartDay(),
        deadlineDay: weeklyReportDeadlineDay(),
        // The last minute a report is on time (23:59 = open through the whole day).
        deadlineTime: weeklyReportDeadlineDisplayTime(),
        reminderDaysBefore: weeklyReportReminderDaysBefore(),
        reminderTime: weeklyReportReminderTime(),
        overdueReminder: weeklyReportOverdueReminder(),
        currentWeek: {
          weekStart: window.weekStart.toISOString().slice(0, 10),
          deadline: window.deadline.toISOString(),
          reminders: window.reminders.map((r) => r.at.toISOString()),
          overdueAt: window.overdueAt?.toISOString() ?? null,
        },
      },
      worker: {
        enabled: this.worker.enabled(),
        intervalSeconds: this.worker.intervalSeconds(),
      },
      email: {
        provider: email?.provider ?? null,
        configured: email?.configured ?? false,
        problem: email ? email.problem : configError,
        // The authorized academy Gmail account every email is sent from.
        sender: email?.sender ?? null,
        fromName: email?.fromName ?? null,
        appUrl: email?.appUrl ?? null,
        // When set, no teacher receives anything: every email goes to this address.
        redirectAllTo: email?.redirectAllTo ?? null,
        maxAttempts: email?.maxAttempts ?? null,
        counts: emailCounts,
        problems: emailProblems,
        recent: emailRecent,
      },
    };
  }

  /**
   * Sends one fixed test message, right now, to an address SUPER_ADMIN chooses —
   * the way to prove the provider, key, sender and domain all work before any
   * teacher is emailed. The answer is the provider's own: accepted with an id,
   * or its error text.
   */
  async sendTestEmail(to: string) {
    let config: ReturnType<typeof emailConfig>;
    try {
      config = emailConfig();
    } catch (error) {
      // Nothing is sent while a setting is malformed — say which one.
      throw new BadRequestException(
        error instanceof Error ? error.message : String(error),
      );
    }
    if (!config.configured) {
      throw new BadRequestException(
        `Email is not configured: ${config.problem}`,
      );
    }
    const rendered = renderEmail(NOTIFICATION_TYPES.TEST, {}, config.appUrl);
    try {
      const providerMessageId = await this.transport.send({ to, ...rendered });
      return {
        accepted: true,
        provider: config.provider,
        // With EMAIL_REDIRECT_ALL_TO set, this — not `to` — is where it went.
        deliveredTo: config.redirectAllTo ?? to,
        providerMessageId,
      };
    } catch (error) {
      // The reason ("authorization revoked", "GMAIL_SENDER_EMAIL does not match"…)
      // is the whole point of this call; it carries no secret of ours.
      const reason = classifyGmailError(error);
      throw new BadGatewayException(reason.message);
    }
  }

  async retryNotifications() {
    const queued = await this.notifications.retryFailed();
    if (queued > 0) await this.notifications.processPending();
    return { queued };
  }
}
