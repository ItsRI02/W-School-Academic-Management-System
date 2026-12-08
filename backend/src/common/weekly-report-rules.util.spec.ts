import {
  academyWallClockToInstant,
  currentWeekStart,
  weeklyReportDeadlineDisplayTime,
  weeklyReportReminderDaysBefore,
  weeklyReportWindow,
  weekStartOf,
} from './weekly-report-rules.util';

const KEYS = [
  'ACADEMY_TIMEZONE',
  'ACADEMY_WEEK_START_DAY',
  'WEEKLY_REPORT_DEADLINE_DAY',
  'WEEKLY_REPORT_DEADLINE_TIME',
  'WEEKLY_REPORT_REMINDER_DAYS_BEFORE',
  'WEEKLY_REPORT_REMINDER_TIME',
  'WEEKLY_REPORT_OVERDUE_REMINDER',
];
const day = (ymd: string) => new Date(`${ymd}T00:00:00.000Z`);

describe('weekly report calendar', () => {
  const saved: Record<string, string | undefined> = {};
  beforeEach(() =>
    KEYS.forEach((k) => ((saved[k] = process.env[k]), delete process.env[k])),
  );
  afterEach(() =>
    KEYS.forEach((k) =>
      saved[k] === undefined
        ? delete process.env[k]
        : (process.env[k] = saved[k]),
    ),
  );

  it('by default: week from Saturday, open through the whole of Tuesday, reminded on Monday at 09:00', () => {
    // 2026-10-10 is a Saturday. Europe/Warsaw is UTC+2 on this date.
    const window = weeklyReportWindow(day('2026-10-10'));

    expect(window.weekEnd).toEqual(day('2026-10-16'));
    // Tuesday is the last day…
    expect(window.deadlineDate).toEqual(day('2026-10-13'));
    // …and the cutoff is the instant it ends: Wednesday 00:00 in Warsaw.
    expect(window.deadline.toISOString()).toBe('2026-10-13T22:00:00.000Z');
    expect(weeklyReportDeadlineDisplayTime()).toBe('23:59');
    // Monday 09:00 in Warsaw.
    expect(window.reminders).toEqual([
      { daysBefore: 1, at: new Date('2026-10-12T07:00:00.000Z') },
    ]);
    // Wednesday 09:00 in Warsaw: the first reminder time after the cutoff.
    expect(window.overdueAt!.toISOString()).toBe('2026-10-14T07:00:00.000Z');
    expect(window.timezone).toBe('Europe/Warsaw');
  });

  it.each([
    ['Tuesday 00:00', '2026-10-12T22:00:00.000Z', false],
    ['Tuesday 12:00', '2026-10-13T10:00:00.000Z', false],
    ['Tuesday 23:59:59', '2026-10-13T21:59:59.999Z', false],
    ['Wednesday 00:00:00', '2026-10-13T22:00:00.000Z', true],
    ['Wednesday 08:00', '2026-10-14T06:00:00.000Z', true],
  ])('%s (academy time) is %s → late = %s', (_label, instant, late) => {
    const { deadline } = weeklyReportWindow(day('2026-10-10'));
    expect(new Date(instant).getTime() >= deadline.getTime()).toBe(late);
  });

  it('the end of Tuesday is resolved in the academy zone, not in UTC', () => {
    process.env.ACADEMY_TIMEZONE = 'America/New_York'; // UTC-4 in October
    expect(weeklyReportWindow(day('2026-10-10')).deadline.toISOString()).toBe(
      '2026-10-14T04:00:00.000Z',
    );
    process.env.ACADEMY_TIMEZONE = 'Asia/Tokyo'; // UTC+9
    expect(weeklyReportWindow(day('2026-10-10')).deadline.toISOString()).toBe(
      '2026-10-13T15:00:00.000Z',
    );
  });

  it('an explicit cutoff time replaces the end of the day', () => {
    process.env.WEEKLY_REPORT_DEADLINE_TIME = '18:00';
    expect(weeklyReportWindow(day('2026-10-10')).deadline.toISOString()).toBe(
      '2026-10-13T16:00:00.000Z',
    );
    expect(weeklyReportDeadlineDisplayTime()).toBe('18:00');
    // "24:00" is another way of writing the default.
    process.env.WEEKLY_REPORT_DEADLINE_TIME = '24:00';
    expect(weeklyReportWindow(day('2026-10-10')).deadline.toISOString()).toBe(
      '2026-10-13T22:00:00.000Z',
    );
  });

  it('finds the week of any day or instant', () => {
    expect(weekStartOf(day('2026-10-10'))).toEqual(day('2026-10-10'));
    expect(weekStartOf(day('2026-10-16'))).toEqual(day('2026-10-10'));
    expect(weekStartOf(day('2026-10-17'))).toEqual(day('2026-10-17'));
    // Friday 22:30 UTC is already Saturday 00:30 in Warsaw: the next week has begun.
    expect(currentWeekStart(new Date('2026-10-16T22:30:00.000Z'))).toEqual(
      day('2026-10-17'),
    );
    expect(currentWeekStart(new Date('2026-10-16T21:30:00.000Z'))).toEqual(
      day('2026-10-10'),
    );
  });

  it('follows the configured cutoff, reminder days and time', () => {
    process.env.WEEKLY_REPORT_DEADLINE_DAY = '1';
    process.env.WEEKLY_REPORT_DEADLINE_TIME = '18:00';
    process.env.WEEKLY_REPORT_REMINDER_DAYS_BEFORE = '0, 2,2';
    process.env.WEEKLY_REPORT_REMINDER_TIME = '08:30';

    const window = weeklyReportWindow(day('2026-10-10'));
    // Monday 18:00 Warsaw.
    expect(window.deadline.toISOString()).toBe('2026-10-12T16:00:00.000Z');
    // Saturday 08:30 and Monday 08:30 — earliest first, duplicates removed.
    expect(window.reminders.map((r) => r.at.toISOString())).toEqual([
      '2026-10-10T06:30:00.000Z',
      '2026-10-12T06:30:00.000Z',
    ]);
    // 08:30 on the deadline day is before the cutoff, so "overdue" waits for the next morning.
    expect(window.overdueAt!.toISOString()).toBe('2026-10-13T06:30:00.000Z');
  });

  it('drops a reminder that would fall after the cutoff, and can disable reminders', () => {
    // A reminder on the deadline day itself is fine while the day is still open…
    process.env.WEEKLY_REPORT_REMINDER_DAYS_BEFORE = '0';
    expect(
      weeklyReportWindow(day('2026-10-10')).reminders.map((r) =>
        r.at.toISOString(),
      ),
    ).toEqual(['2026-10-13T07:00:00.000Z']);
    // …but not once an explicit cutoff has already passed that morning.
    process.env.WEEKLY_REPORT_DEADLINE_TIME = '08:00';
    expect(weeklyReportWindow(day('2026-10-10')).reminders).toEqual([]);
    delete process.env.WEEKLY_REPORT_DEADLINE_TIME;

    process.env.WEEKLY_REPORT_REMINDER_DAYS_BEFORE = 'none';
    process.env.WEEKLY_REPORT_OVERDUE_REMINDER = 'false';
    const window = weeklyReportWindow(day('2026-10-10'));
    expect(weeklyReportReminderDaysBefore()).toEqual([]);
    expect(window.reminders).toEqual([]);
    expect(window.overdueAt).toBeNull();
  });

  it('a deadline on the first day of the week is the end of that day; an explicit 00:00 moves a week on', () => {
    process.env.WEEKLY_REPORT_DEADLINE_DAY = '6';
    expect(weeklyReportWindow(day('2026-10-10')).deadlineDate).toEqual(
      day('2026-10-10'),
    );
    process.env.WEEKLY_REPORT_DEADLINE_TIME = '00:00';
    expect(weeklyReportWindow(day('2026-10-10')).deadlineDate).toEqual(
      day('2026-10-17'),
    );
  });

  it('resolves wall-clock times through the zone, including across DST', () => {
    process.env.ACADEMY_TIMEZONE = 'Europe/Paris';
    // Summer time (UTC+2) and winter time (UTC+1).
    expect(
      academyWallClockToInstant(day('2026-07-01'), '09:00').toISOString(),
    ).toBe('2026-07-01T07:00:00.000Z');
    expect(
      academyWallClockToInstant(day('2026-12-01'), '09:00').toISOString(),
    ).toBe('2026-12-01T08:00:00.000Z');
  });

  it('every week of 2026–2027 in Warsaw preserves local reminder and deadline times across DST', () => {
    const fmt = new Intl.DateTimeFormat('sv-SE', {
      timeZone: 'Europe/Warsaw',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    });
    let weekStart = day('2026-01-03');
    for (let i = 0; i < 104; i += 1) {
      const window = weeklyReportWindow(weekStart);
      const monday = new Date(weekStart.getTime() + 2 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      const wednesday = new Date(weekStart.getTime() + 4 * 86_400_000)
        .toISOString()
        .slice(0, 10);
      expect(fmt.format(window.reminders[0].at)).toBe(`${monday} 09:00:00`);
      expect(fmt.format(window.deadline)).toBe(`${wednesday} 00:00:00`);
      expect(fmt.format(window.overdueAt!)).toBe(`${wednesday} 09:00:00`);
      weekStart = new Date(weekStart.getTime() + 7 * 86_400_000);
    }
  });

  it.each([
    // Clocks go back on Sunday 2026-10-25: Monday is already on winter time.
    ['2026-10-24', '2026-10-26T08:00:00.000Z', '2026-10-27T23:00:00.000Z'],
    // Clocks go forward on Sunday 2027-03-28: Monday is already on summer time.
    ['2027-03-27', '2027-03-29T07:00:00.000Z', '2027-03-30T22:00:00.000Z'],
  ])(
    'with a DST zone (Europe/Paris), the week of %s still reminds at Monday 09:00 and closes as Tuesday ends',
    (weekStart, reminder, deadline) => {
      process.env.ACADEMY_TIMEZONE = 'Europe/Paris';
      const window = weeklyReportWindow(day(weekStart));
      expect(window.reminders.map((r) => r.at.toISOString())).toEqual([
        reminder,
      ]);
      expect(window.deadline.toISOString()).toBe(deadline);
    },
  );

  it('the reporting week changes at Saturday 00:00 academy time, not UTC', () => {
    // Friday 23:59 in Warsaw is still the week of 2026-10-10…
    expect(currentWeekStart(new Date('2026-10-16T21:59:00.000Z'))).toEqual(
      day('2026-10-10'),
    );
    // …and Saturday 00:00 in Warsaw (still Friday in UTC) starts the next one.
    expect(currentWeekStart(new Date('2026-10-16T22:00:00.000Z'))).toEqual(
      day('2026-10-17'),
    );
  });

  it.each([
    ['WEEKLY_REPORT_DEADLINE_DAY', '7'],
    ['WEEKLY_REPORT_DEADLINE_DAY', 'tuesday'],
    ['WEEKLY_REPORT_DEADLINE_TIME', '25:00'],
    ['WEEKLY_REPORT_DEADLINE_TIME', '9am'],
    ['WEEKLY_REPORT_REMINDER_TIME', '9:00'],
    ['WEEKLY_REPORT_REMINDER_DAYS_BEFORE', '1,x'],
    ['WEEKLY_REPORT_OVERDUE_REMINDER', 'yes'],
  ])(
    'a malformed %s ("%s") fails loudly instead of moving the deadline',
    (key, value) => {
      process.env[key] = value;
      expect(() => weeklyReportWindow(day('2026-10-10'))).toThrow(key);
    },
  );
});
