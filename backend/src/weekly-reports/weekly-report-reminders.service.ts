import { Injectable, OnModuleInit } from '@nestjs/common';

import { UserRole } from '../../generated/prisma/client';
import { formatDateOnly, toDateOnly } from '../common/current-teacher.util';
import {
  addDays,
  currentWeekStart,
  reportClock,
  weeklyReportDeadlineDisplayTime,
  weeklyReportWindow,
} from '../common/weekly-report-rules.util';
import { NOTIFICATION_TYPES } from '../notifications/email.templates';
import {
  NotificationInput,
  NotificationsService,
} from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { BackgroundWorkerService } from './background-worker.service';
import { WeeklyReportsService } from './weekly-reports.service';

type Missing = Awaited<
  ReturnType<WeeklyReportsService['missingAssignments']>
>[number];

/**
 * Deadline reminders.
 *
 * Each pass asks one question per reminder moment of the current week: "has this
 * moment passed, and is it still worth acting on?". If so, every teacher who still
 * owes a report gets one row in the outbox, keyed by week + moment + teacher —
 * so however often the worker runs, each teacher is reminded at most once per
 * moment, and a teacher who has submitted everything is never in the list.
 *
 * A moment that was missed entirely (the server was down across it) is skipped
 * once it is stale: a "deadline tomorrow" email is not sent after the deadline.
 */
@Injectable()
export class WeeklyReportRemindersService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly reports: WeeklyReportsService,
    private readonly worker: BackgroundWorkerService,
  ) {}

  onModuleInit(): void {
    this.worker.register('weekly-report-reminders', 10, () =>
      this.enqueueDue(),
    );
    this.worker.register('email-outbox', 20, () =>
      this.notifications.processPending(),
    );

    // Checked again at send time: between queueing and a (possibly retried)
    // delivery the teacher may have submitted, and must then not be reminded.
    const stillMissing = async (notification: { data: unknown }) => {
      const data = notification.data as {
        teacherId?: string;
        weekStart?: string;
      };
      if (!data.teacherId || !data.weekStart) return null;
      const missing = await this.reports.missingAssignments(
        toDateOnly(data.weekStart),
      );
      return missing.some((m) => m.teacher.id === data.teacherId)
        ? null
        : 'The teacher has submitted every report for this week';
    };
    // A before-deadline reminder retried after the deadline (backoff, a daily
    // Gmail limit, the Retry button) would announce a deadline that is over: the
    // same staleness rule enqueueDue() applies when queueing.
    const beforeDeadline = async (
      notification: { data: unknown },
      now: Date,
    ) => {
      const weekStart = (notification.data as { weekStart?: string }).weekStart;
      if (
        weekStart &&
        now.getTime() >=
          weeklyReportWindow(toDateOnly(weekStart)).deadline.getTime()
      ) {
        return 'The deadline has passed — a "before the deadline" reminder is no longer accurate';
      }
      return stillMissing(notification);
    };
    this.notifications.registerGuard(
      NOTIFICATION_TYPES.REMINDER,
      beforeDeadline,
    );
    this.notifications.registerGuard(NOTIFICATION_TYPES.OVERDUE, stillMissing);
  }

  /** Queues every reminder that is due right now. Idempotent. */
  async enqueueDue(now: Date = reportClock.now()): Promise<number> {
    const weekStart = currentWeekStart(now);
    const window = weeklyReportWindow(weekStart);
    const weekEndInstant = addDays(window.weekEnd, 2).getTime();
    const time = now.getTime();

    // [moment key, type] for each moment that has arrived and is not stale.
    const due: { key: string; type: string }[] = [];
    for (const reminder of window.reminders) {
      if (time >= reminder.at.getTime() && time < window.deadline.getTime()) {
        due.push({
          key: `before-${reminder.daysBefore}`,
          type: NOTIFICATION_TYPES.REMINDER,
        });
      }
    }
    const overdue =
      window.overdueAt !== null &&
      time >= window.overdueAt.getTime() &&
      time < weekEndInstant;
    if (overdue) due.push({ key: 'overdue', type: NOTIFICATION_TYPES.OVERDUE });
    if (due.length === 0) return 0;

    const missing = await this.reports.missingAssignments(weekStart);
    if (missing.length === 0) return 0;

    const week = formatDateOnly(weekStart);
    const base = {
      weekStart: week,
      deadlineText: `${formatDateOnly(window.deadlineDate)} ${weeklyReportDeadlineDisplayTime()}`,
      timezone: window.timezone,
    };

    const byTeacher = new Map<string, Missing[]>();
    for (const row of missing) {
      byTeacher.set(row.teacher.id, [
        ...(byTeacher.get(row.teacher.id) ?? []),
        row,
      ]);
    }

    const items: NotificationInput[] = [];
    for (const moment of due) {
      for (const [teacherId, rows] of byTeacher) {
        const teacher = rows[0].teacher;
        const name = `${teacher.firstName} ${teacher.lastName}`.trim();
        items.push({
          type: moment.type,
          dedupeKey: `weekly-report:${week}:${moment.key}:${teacherId}`,
          // No address → the row is recorded as SKIPPED, with the reason.
          recipientEmail: teacher.user?.email ?? teacher.email ?? null,
          recipientName: name,
          recipientId: teacher.user?.id ?? null,
          data: {
            ...base,
            recipientName: name,
            // Read by the send-time guard above.
            ...({ teacherId } as object),
            items: rows.map((row) => ({
              groupName: row.group.name,
              subjectName: row.subject.name,
              courseName: row.group.courseTerm.course.name,
            })),
          },
        });
      }
    }

    if (overdue)
      items.push(...(await this.missingDigests(week, base, missing)));

    return this.notifications.enqueue(this.prisma, items);
  }

  /** One "these reports are missing" email per follow-up person, once per week. */
  private async missingDigests(
    week: string,
    base: { weekStart: string; deadlineText: string; timezone: string },
    missing: Missing[],
  ): Promise<NotificationInput[]> {
    const reviewers = await this.prisma.user.findMany({
      where: {
        isDeleted: false,
        isActive: true,
        OR: [
          { role: UserRole.SUPER_ADMIN },
          {
            role: UserRole.PEDAGOGIES,
            teacher: { isDeleted: false, isActive: true },
          },
        ],
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        role: true,
        teacher: { select: { branchId: true } },
      },
    });

    const items: NotificationInput[] = [];
    for (const reviewer of reviewers) {
      // A Pedagogy Manager only hears about their own branch.
      const rows =
        reviewer.role === UserRole.SUPER_ADMIN
          ? missing
          : missing.filter(
              (row) => row.group.branch.id === reviewer.teacher?.branchId,
            );
      if (rows.length === 0) continue;
      const name = `${reviewer.firstName} ${reviewer.lastName}`.trim();
      items.push({
        type: NOTIFICATION_TYPES.MISSING_DIGEST,
        dedupeKey: `weekly-report:${week}:missing-digest:${reviewer.id}`,
        recipientEmail: reviewer.email,
        recipientName: name,
        recipientId: reviewer.id,
        data: {
          ...base,
          recipientName: name,
          items: rows.map((row) => ({
            teacherName:
              `${row.teacher.firstName} ${row.teacher.lastName}`.trim(),
            groupName: row.group.name,
            subjectName: row.subject.name,
          })),
        },
      });
    }
    return items;
  }
}
