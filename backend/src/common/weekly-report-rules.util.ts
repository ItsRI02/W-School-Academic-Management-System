import { academyNow, academyTimezone } from './academy-time.util';
import { academyWeekStartDay } from './business-rules.util';

/**
 * The weekly-report calendar: which academy week an instant belongs to, when that
 * week's report is due, and when reminders go out. Like business-rules.util.ts,
 * every rule is read from the environment with a documented default, and a
 * malformed value fails loudly instead of silently moving a deadline.
 *
 * | Variable                           | Default | Rule                                                        |
 * | ---------------------------------- | ------- | ----------------------------------------------------------- |
 * | WEEKLY_REPORT_DEADLINE_DAY         | 2       | last day reports are due, 0 = Sunday .. 6 = Saturday (2 = Tuesday) |
 * | WEEKLY_REPORT_DEADLINE_TIME        | (unset) | cutoff on that day; unset = the end of that day             |
 * | WEEKLY_REPORT_REMINDER_DAYS_BEFORE | 1       | comma-separated days before the deadline day to remind on   |
 * | WEEKLY_REPORT_REMINDER_TIME        | 09:00   | wall-clock time reminders are sent at                       |
 * | WEEKLY_REPORT_OVERDUE_REMINDER     | true    | also remind (once) after the deadline has passed            |
 *
 * All wall-clock values are in ACADEMY_TIMEZONE; the week starts on
 * ACADEMY_WEEK_START_DAY.
 *
 * By default reports stay open through the whole of Tuesday: the cutoff is the
 * instant Tuesday ends (midnight between Tuesday and Wednesday, academy time). A
 * report submitted before that instant is on time; at or after it, late. Setting
 * WEEKLY_REPORT_DEADLINE_TIME moves the cutoff to that time on the deadline day.
 */

/**
 * "Now" for everything that decides which week it is and whether a report is
 * late. One function, so tests can stand at an exact instant (Tuesday 23:59,
 * Wednesday 00:00) without touching the system clock that tokens depend on.
 */
export const reportClock = { now: (): Date => new Date() };

const DAY_MS = 24 * 60 * 60 * 1000;

function readDay(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^[0-6]$/.test(raw)) {
    throw new Error(
      `Invalid ${name} "${raw}" — expected 0 (Sunday) to 6 (Saturday).`,
    );
  }
  return Number(raw);
}

function readTime(name: string, fallback: string): string {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(raw)) {
    throw new Error(`Invalid ${name} "${raw}" — expected "HH:mm" (24-hour).`);
  }
  return raw;
}

export function weeklyReportDeadlineDay(): number {
  return readDay('WEEKLY_REPORT_DEADLINE_DAY', 2);
}

/** The configured cutoff time on the deadline day, or null for "the end of that day". */
export function weeklyReportDeadlineTime(): string | null {
  const raw = process.env.WEEKLY_REPORT_DEADLINE_TIME?.trim();
  if (!raw || raw === '24:00') return null;
  return readTime('WEEKLY_REPORT_DEADLINE_TIME', '00:00');
}

/** The deadline time as shown to people: "23:59" for an end-of-day deadline, else the configured time. */
export function weeklyReportDeadlineDisplayTime(): string {
  return weeklyReportDeadlineTime() ?? '23:59';
}

export function weeklyReportReminderTime(): string {
  return readTime('WEEKLY_REPORT_REMINDER_TIME', '09:00');
}

/** Days before the deadline day on which a reminder is sent — distinct, largest first. */
export function weeklyReportReminderDaysBefore(): number[] {
  const raw = process.env.WEEKLY_REPORT_REMINDER_DAYS_BEFORE?.trim();
  if (raw === undefined || raw === '') return [1];
  if (raw.toLowerCase() === 'none') return [];
  const days = raw.split(',').map((part) => part.trim());
  if (days.some((day) => !/^[0-6]$/.test(day))) {
    throw new Error(
      `Invalid WEEKLY_REPORT_REMINDER_DAYS_BEFORE "${raw}" — expected comma-separated whole numbers from 0 to 6, or "none".`,
    );
  }
  return [...new Set(days.map(Number))].sort((a, b) => b - a);
}

export function weeklyReportOverdueReminder(): boolean {
  const raw = process.env.WEEKLY_REPORT_OVERDUE_REMINDER?.trim().toLowerCase();
  if (!raw) return true;
  if (raw !== 'true' && raw !== 'false') {
    throw new Error(
      `Invalid WEEKLY_REPORT_OVERDUE_REMINDER "${raw}" — expected "true" or "false".`,
    );
  }
  return raw === 'true';
}

/**
 * The instant at which the academy's wall clock reads `time` on `date`
 * (`date` is midnight UTC of the local calendar day, as @db.Date round-trips).
 * Resolved through the IANA zone, so DST is the platform's job, not ours.
 */
export function academyWallClockToInstant(date: Date, time: string): Date {
  const [hours, minutes] = time.split(':').map(Number);
  const target = date.getTime() + (hours * 60 + minutes) * 60_000;
  let guess = target;
  for (let i = 0; i < 3; i += 1) {
    const local = academyNow(new Date(guess));
    const [h, m] = local.time.split(':').map(Number);
    guess += target - (local.date.getTime() + (h * 60 + m) * 60_000);
  }
  return new Date(guess);
}

/** First day (midnight UTC, @db.Date form) of the academy week containing `day`. */
export function weekStartOf(day: Date): Date {
  const daysIntoWeek = (day.getUTCDay() - academyWeekStartDay() + 7) % 7;
  return new Date(day.getTime() - daysIntoWeek * DAY_MS);
}

/** The academy week the given instant falls in. */
export function currentWeekStart(now: Date = reportClock.now()): Date {
  return weekStartOf(academyNow(now).date);
}

export function addDays(day: Date, days: number): Date {
  return new Date(day.getTime() + days * DAY_MS);
}

export type WeeklyReportWindow = {
  weekStart: Date;
  /** Last day of the week (inclusive). */
  weekEnd: Date;
  /** The last calendar day a report is due (Tuesday by default). */
  deadlineDate: Date;
  /** The cutoff instant: a submission before it is on time, at or after it late. */
  deadline: Date;
  /** Reminder instants strictly before the deadline, earliest first. */
  reminders: { daysBefore: number; at: Date }[];
  /** When the single "overdue" reminder goes out, or null when disabled. */
  overdueAt: Date | null;
  timezone: string;
};

/**
 * Everything dated about one reporting week. The deadline day is the first
 * WEEKLY_REPORT_DEADLINE_DAY on or after the week's first day, and the cutoff is
 * the end of that day unless a time is configured. A configured cutoff at the
 * very first instant of the week moves to the same day one week later, so a
 * week always has some time in which a report can be on time.
 */
export function weeklyReportWindow(weekStart: Date): WeeklyReportWindow {
  const time = weeklyReportDeadlineTime();
  let offset = (weeklyReportDeadlineDay() - academyWeekStartDay() + 7) % 7;
  if (offset === 0 && time === '00:00') offset = 7;

  const deadlineDate = addDays(weekStart, offset);
  // End of the day = the first instant of the next one, resolved in the academy's zone.
  const deadline =
    time === null
      ? academyWallClockToInstant(addDays(deadlineDate, 1), '00:00')
      : academyWallClockToInstant(deadlineDate, time);
  const reminderTime = weeklyReportReminderTime();

  const reminders = weeklyReportReminderDaysBefore()
    .map((daysBefore) => ({
      daysBefore,
      at: academyWallClockToInstant(
        addDays(deadlineDate, -daysBefore),
        reminderTime,
      ),
    }))
    .filter((reminder) => reminder.at.getTime() < deadline.getTime());

  let overdueAt: Date | null = null;
  if (weeklyReportOverdueReminder()) {
    overdueAt = academyWallClockToInstant(deadlineDate, reminderTime);
    if (overdueAt.getTime() < deadline.getTime()) {
      overdueAt = academyWallClockToInstant(
        addDays(deadlineDate, 1),
        reminderTime,
      );
    }
  }

  return {
    weekStart,
    weekEnd: addDays(weekStart, 6),
    deadlineDate,
    deadline,
    reminders,
    overdueAt,
    timezone: academyTimezone(),
  };
}
