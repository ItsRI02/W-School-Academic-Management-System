/**
 * The academy's wall clock.
 *
 * Session times (CourseSession.startTime/endTime, Schedule.startTime/endTime)
 * are stored as bare "HH:mm" strings typed by staff into an <input type="time">,
 * and session dates come from an <input type="date"> — both are *local wall
 * clock* values with no offset attached. Anything that compares "now" against
 * them therefore has to resolve "now" in the same wall clock, not in UTC.
 *
 * Reading the clock with `new Date().toISOString()` mixes the two: it yields a
 * UTC date and a UTC "HH:mm", which are compared against local strings. In any
 * zone east of Greenwich that makes an already-finished session look like it is
 * still running (see the check-in regression tests).
 *
 * The zone is an IANA name, resolved from ACADEMY_TIMEZONE, so DST — where a
 * deployment has any — is handled by the platform rather than by an offset
 * arithmetic of our own. No fixed offset is ever hard-coded here.
 */

/**
 * Default zone for this deployment. Daradjat Academy is an Algerian academy
 * (branch codes/addresses, Arabic + French UI, "البليدة" in the frontend
 * constants), and Africa/Algiers is the zone its staff type times in.
 * Override with ACADEMY_TIMEZONE for any other deployment; the value is an
 * IANA zone id, never an offset.
 */
export const DEFAULT_ACADEMY_TIMEZONE = 'Africa/Algiers';

/** Cache one formatter per zone — constructing Intl formatters is expensive. */
const formatterCache = new Map<string, Intl.DateTimeFormat>();

/** The configured IANA zone id. */
export function academyTimezone(): string {
  const configured = process.env.ACADEMY_TIMEZONE?.trim();
  return configured && configured.length > 0
    ? configured
    : DEFAULT_ACADEMY_TIMEZONE;
}

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  const cached = formatterCache.get(timeZone);
  if (cached) return cached;

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      // h23 keeps midnight as "00" instead of the "24" that hour12:false
      // produces on some ICU builds.
      hourCycle: 'h23',
    });
  } catch {
    // A typo'd zone must fail loudly: silently falling back to UTC would
    // reintroduce exactly the skew this module exists to remove, and would
    // corrupt the attendance ledger without any visible symptom.
    throw new Error(
      `Invalid ACADEMY_TIMEZONE "${timeZone}" — expected an IANA time zone id such as "Africa/Algiers".`,
    );
  }

  formatterCache.set(timeZone, formatter);
  return formatter;
}

/**
 * "Now" as the academy sees it: the calendar date and the "HH:mm" wall clock of
 * the same instant, both resolved in the configured zone so they can never
 * disagree about which side of midnight the instant falls on.
 *
 * `date` is midnight UTC of that local calendar day, which is exactly how
 * CourseSession.date (@db.Date) round-trips through Prisma — so it can be used
 * directly as an equality filter.
 */
export function academyNow(now: Date = new Date()): {
  date: Date;
  time: string;
} {
  const parts = formatterFor(academyTimezone()).formatToParts(now);
  const get = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? '';

  const year = get('year');
  const month = get('month');
  const day = get('day');
  const hour = get('hour') === '24' ? '00' : get('hour');
  const minute = get('minute');

  return {
    date: new Date(`${year}-${month}-${day}T00:00:00.000Z`),
    time: `${hour}:${minute}`,
  };
}

/** The academy's current calendar day, as midnight UTC (matches @db.Date). */
export function academyToday(now: Date = new Date()): Date {
  return academyNow(now).date;
}
