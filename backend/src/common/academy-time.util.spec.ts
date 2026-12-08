import {
  DEFAULT_ACADEMY_TIMEZONE,
  academyNow,
  academyTimezone,
  academyToday,
} from './academy-time.util';

describe('academy-time.util', () => {
  const originalTz = process.env.ACADEMY_TIMEZONE;

  afterEach(() => {
    if (originalTz === undefined) delete process.env.ACADEMY_TIMEZONE;
    else process.env.ACADEMY_TIMEZONE = originalTz;
  });

  describe('academyTimezone', () => {
    it('defaults to the deployment zone when ACADEMY_TIMEZONE is unset', () => {
      delete process.env.ACADEMY_TIMEZONE;
      expect(academyTimezone()).toBe(DEFAULT_ACADEMY_TIMEZONE);
      expect(DEFAULT_ACADEMY_TIMEZONE).toBe('Europe/Warsaw');
    });

    it('is overridable with an IANA zone id', () => {
      process.env.ACADEMY_TIMEZONE = 'Europe/Paris';
      expect(academyTimezone()).toBe('Europe/Paris');
    });

    it('treats an empty or whitespace-only value as unset', () => {
      process.env.ACADEMY_TIMEZONE = '   ';
      expect(academyTimezone()).toBe(DEFAULT_ACADEMY_TIMEZONE);
    });
  });

  describe('academyNow', () => {
    it('reads the wall clock in the configured zone, not UTC', () => {
      process.env.ACADEMY_TIMEZONE = 'Africa/Algiers';

      // 08:45 UTC is 09:45 in Algiers (UTC+1, no DST).
      const { date, time } = academyNow(new Date('2026-09-09T08:45:00.000Z'));

      expect(time).toBe('09:45');
      expect(date.toISOString()).toBe('2026-09-09T00:00:00.000Z');
    });

    it('returns midnight UTC for the local calendar day, matching @db.Date storage', () => {
      process.env.ACADEMY_TIMEZONE = 'Africa/Algiers';

      const { date } = academyNow(new Date('2026-09-09T14:20:00.000Z'));

      expect(date.toISOString()).toBe('2026-09-09T00:00:00.000Z');
      expect(date.getTime() % 86_400_000).toBe(0);
    });

    it('keeps the date on the local side of midnight when UTC is still the previous day', () => {
      process.env.ACADEMY_TIMEZONE = 'Africa/Algiers';

      // 23:30 UTC on the 8th is already 00:30 on the 9th in Algiers.
      const { date, time } = academyNow(new Date('2026-09-08T23:30:00.000Z'));

      expect(time).toBe('00:30');
      expect(date.toISOString()).toBe('2026-09-09T00:00:00.000Z');
    });

    it('keeps the date on the local side of midnight when UTC has already rolled over', () => {
      process.env.ACADEMY_TIMEZONE = 'America/New_York';

      // 02:30 UTC on the 9th is still 22:30 on the 8th in New York.
      const { date, time } = academyNow(new Date('2026-09-09T02:30:00.000Z'));

      expect(time).toBe('22:30');
      expect(date.toISOString()).toBe('2026-09-08T00:00:00.000Z');
    });

    it('renders local midnight as 00:00, never 24:00', () => {
      process.env.ACADEMY_TIMEZONE = 'Africa/Algiers';

      expect(academyNow(new Date('2026-09-08T23:00:00.000Z')).time).toBe(
        '00:00',
      );
    });

    it('zero-pads hours and minutes so string comparison against "HH:mm" is ordered', () => {
      process.env.ACADEMY_TIMEZONE = 'Africa/Algiers';

      const { time } = academyNow(new Date('2026-09-09T06:05:00.000Z'));

      expect(time).toBe('07:05');
      expect(time < '10:00').toBe(true); // lexicographic order matches clock order
    });

    it('follows daylight saving in zones that observe it, without offset arithmetic', () => {
      process.env.ACADEMY_TIMEZONE = 'Europe/Warsaw';

      // Warsaw is UTC+1 in January and UTC+2 in July.
      expect(academyNow(new Date('2026-01-15T12:00:00.000Z')).time).toBe(
        '13:00',
      );
      expect(academyNow(new Date('2026-07-15T12:00:00.000Z')).time).toBe(
        '14:00',
      );
    });

    it('supports UTC explicitly, for deployments that want it', () => {
      process.env.ACADEMY_TIMEZONE = 'UTC';

      const { date, time } = academyNow(new Date('2026-09-09T08:45:00.000Z'));

      expect(time).toBe('08:45');
      expect(date.toISOString()).toBe('2026-09-09T00:00:00.000Z');
    });

    it('throws a named error on a misconfigured zone instead of silently using UTC', () => {
      process.env.ACADEMY_TIMEZONE = 'Not/AZone';

      expect(() => academyNow(new Date())).toThrow(/ACADEMY_TIMEZONE/);
    });
  });

  describe('academyToday', () => {
    it('agrees with academyNow about the current local day', () => {
      process.env.ACADEMY_TIMEZONE = 'Africa/Algiers';
      const instant = new Date('2026-09-08T23:30:00.000Z');

      expect(academyToday(instant).toISOString()).toBe(
        academyNow(instant).date.toISOString(),
      );
      expect(academyToday(instant).toISOString()).toBe(
        '2026-09-09T00:00:00.000Z',
      );
    });
  });
});
