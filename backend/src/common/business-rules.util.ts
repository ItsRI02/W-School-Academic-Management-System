/**
 * Teachers V2 business rules that are decisions of the academy, not properties of
 * the code. Each one is read from the environment with a documented default, so a
 * rule can be changed per deployment without a code change or a schema migration —
 * the same approach academy-time.util.ts takes for ACADEMY_TIMEZONE.
 *
 * | Variable                        | Default   | Rule                                             |
 * | ------------------------------- | --------- | ------------------------------------------------ |
 * | TEACHER_SCORE_MIN               | 0         | lowest score SUPER_ADMIN may give a teacher      |
 * | TEACHER_SCORE_MAX               | 100       | highest score SUPER_ADMIN may give a teacher     |
 * | ACADEMY_WEEK_START_DAY          | 6         | first day of the week, 0 = Sunday .. 6 = Saturday|
 * | OBSERVATION_GROUP_PROGRESS_MODE | average   | "average" or "latest" (see groupProgressMode)    |
 * | OBSERVATION_ONE_PER_SESSION     | true      | one observation per teacher per course session   |
 *
 * A malformed value fails loudly instead of silently falling back to the default:
 * a typo must not quietly change who can score what or which reports are accepted.
 */

function readInt(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  if (!/^-?\d+$/.test(raw)) {
    throw new Error(`Invalid ${name} "${raw}" — expected a whole number.`);
  }
  return Number(raw);
}

/** Inclusive range a teacher's score must fall in. */
export function teacherScoreRange(): { min: number; max: number } {
  const min = readInt('TEACHER_SCORE_MIN', 0);
  const max = readInt('TEACHER_SCORE_MAX', 100);
  if (min >= max) {
    throw new Error(
      `TEACHER_SCORE_MIN (${min}) must be lower than TEACHER_SCORE_MAX (${max}).`,
    );
  }
  return { min, max };
}

/** First day of the academy week, in Schedule.dayOfWeek numbering (0 = Sunday .. 6 = Saturday). */
export function academyWeekStartDay(): number {
  const day = readInt('ACADEMY_WEEK_START_DAY', 6);
  if (day < 0 || day > 6) {
    throw new Error(
      `Invalid ACADEMY_WEEK_START_DAY "${day}" — expected 0 (Sunday) to 6 (Saturday).`,
    );
  }
  return day;
}

export type GroupProgressMode = 'average' | 'latest';

/**
 * How a group's "progress" is derived from its observations:
 * - "average": mean of the progress percentages of the teacher's observations for the group;
 * - "latest":  the progress percentage of the most recent of those observations.
 */
export function groupProgressMode(): GroupProgressMode {
  const raw = process.env.OBSERVATION_GROUP_PROGRESS_MODE?.trim().toLowerCase();
  if (!raw) return 'average';
  if (raw !== 'average' && raw !== 'latest') {
    throw new Error(
      `Invalid OBSERVATION_GROUP_PROGRESS_MODE "${raw}" — expected "average" or "latest".`,
    );
  }
  return raw;
}

/** Whether a teacher is limited to one observation per course session. */
export function oneObservationPerSession(): boolean {
  const raw = process.env.OBSERVATION_ONE_PER_SESSION?.trim().toLowerCase();
  if (!raw) return true;
  if (raw !== 'true' && raw !== 'false') {
    throw new Error(
      `Invalid OBSERVATION_ONE_PER_SESSION "${raw}" — expected "true" or "false".`,
    );
  }
  return raw === 'true';
}
