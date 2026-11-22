import {
  academyWeekStartDay,
  groupProgressMode,
  oneObservationPerSession,
  teacherScoreRange,
} from './business-rules.util';

const VARIABLES = [
  'TEACHER_SCORE_MIN',
  'TEACHER_SCORE_MAX',
  'ACADEMY_WEEK_START_DAY',
  'OBSERVATION_GROUP_PROGRESS_MODE',
  'OBSERVATION_ONE_PER_SESSION',
];

describe('business rules', () => {
  const saved: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const name of VARIABLES) {
      saved[name] = process.env[name];
      delete process.env[name];
    }
  });

  afterEach(() => {
    for (const name of VARIABLES) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  });

  it('defaults: score 0–100, week from Saturday, average progress, one observation per session', () => {
    expect(teacherScoreRange()).toEqual({ min: 0, max: 100 });
    expect(academyWeekStartDay()).toBe(6);
    expect(groupProgressMode()).toBe('average');
    expect(oneObservationPerSession()).toBe(true);
  });

  it('every rule can be changed from the environment, without a restart', () => {
    process.env.TEACHER_SCORE_MIN = '1';
    process.env.TEACHER_SCORE_MAX = ' 20 ';
    process.env.ACADEMY_WEEK_START_DAY = '0';
    process.env.OBSERVATION_GROUP_PROGRESS_MODE = 'Latest';
    process.env.OBSERVATION_ONE_PER_SESSION = 'false';

    expect(teacherScoreRange()).toEqual({ min: 1, max: 20 });
    expect(academyWeekStartDay()).toBe(0);
    expect(groupProgressMode()).toBe('latest');
    expect(oneObservationPerSession()).toBe(false);
  });

  it.each([
    ['TEACHER_SCORE_MAX', 'ten', teacherScoreRange],
    ['TEACHER_SCORE_MAX', '12.5', teacherScoreRange],
    ['TEACHER_SCORE_MIN', '100', teacherScoreRange], // min must stay below max
    ['ACADEMY_WEEK_START_DAY', '7', academyWeekStartDay],
    ['ACADEMY_WEEK_START_DAY', 'saturday', academyWeekStartDay],
    ['OBSERVATION_GROUP_PROGRESS_MODE', 'median', groupProgressMode],
    ['OBSERVATION_ONE_PER_SESSION', 'yes', oneObservationPerSession],
  ])(
    'a malformed %s ("%s") fails loudly instead of falling back',
    (name, value, read) => {
      process.env[name] = value;
      expect(() => read()).toThrow(name);
    },
  );
});
