import { Test, TestingModule } from '@nestjs/testing';

import { AttendanceService } from './attendance.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * BUG-001 regression suite.
 *
 * Check-in used to read "now" from `new Date().toISOString()` — a UTC clock —
 * and compare its "HH:mm" against CourseSession.startTime/endTime, which are
 * local wall-clock strings typed by staff. In Africa/Algiers (UTC+1) that made
 * the server believe it was an hour earlier than it was, so a session that had
 * already finished still passed the `endTime > now` filter and was selected as
 * the check-in target ahead of the session actually in progress.
 *
 * Every test here pins ACADEMY_TIMEZONE explicitly and drives the clock with
 * fake timers, so the assertions describe the academy's wall clock rather than
 * the machine the suite happens to run on.
 */

const ALGIERS = 'Africa/Algiers'; // UTC+1 year-round, no DST

/** The UTC instant at which the Algiers wall clock reads `hhmm` on 2026-09-09. */
const algiersLocal = (hhmm: string): Date => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 8, 9, h - 1, m, 0));
};

const TODAY = new Date('2026-09-09T00:00:00.000Z');

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const student = {
  id: 's1',
  studentCode: 'STU_CHL_0001',
  firstName: 'Ahmed',
  lastName: 'B',
  branchId: 'b1',
  isDeleted: false,
};

type SessionFixture = {
  id: string;
  groupId: string;
  startTime: string;
  endTime: string;
};

const session = (
  id: string,
  groupId: string,
  startTime: string,
  endTime: string,
): SessionFixture => ({ id, groupId, startTime, endTime });

describe('AttendanceService.checkIn — academy wall clock (BUG-001)', () => {
  let service: AttendanceService;
  let prisma: any;
  const originalTz = process.env.ACADEMY_TIMEZONE;

  beforeEach(async () => {
    process.env.ACADEMY_TIMEZONE = ALGIERS;

    prisma = {
      student: { findFirst: jest.fn() },
      enrollment: { findMany: jest.fn() },
      courseSession: { findMany: jest.fn() },
      attendance: {
        findFirst: jest.fn(),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AttendanceService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<AttendanceService>(AttendanceService);
  });

  afterEach(() => {
    jest.useRealTimers();
    if (originalTz === undefined) delete process.env.ACADEMY_TIMEZONE;
    else process.env.ACADEMY_TIMEZONE = originalTz;
  });

  /** Arrange a scan at a given Algiers wall-clock time against these sessions. */
  const scanAt = async (
    localTime: string,
    sessions: SessionFixture[],
    opts: { alreadyPresentOn?: string } = {},
  ) => {
    jest.useFakeTimers().setSystemTime(algiersLocal(localTime));

    prisma.student.findFirst.mockResolvedValue(student);
    prisma.enrollment.findMany.mockResolvedValue(
      Array.from(new Set(sessions.map((s) => s.groupId))).map((groupId) => ({
        id: `enr-${groupId}`,
        groupId,
      })),
    );
    prisma.courseSession.findMany.mockResolvedValue(
      sessions.map((s) => ({
        ...s,
        date: TODAY,
        status: 'SCHEDULED',
        isDeleted: false,
        group: { id: s.groupId, name: `Group ${s.groupId}`, isDeleted: false },
      })),
    );

    prisma.attendance.findFirst.mockImplementation((args: any) => {
      const wanted = args?.where?.courseSessionId;
      const matches =
        typeof wanted === 'object' && wanted?.in
          ? wanted.in.includes(opts.alreadyPresentOn)
          : wanted === opts.alreadyPresentOn;
      if (opts.alreadyPresentOn && matches) {
        return Promise.resolve({
          id: 'att-existing',
          courseSessionId: opts.alreadyPresentOn,
          status: 'PRESENT',
        });
      }
      // After createMany, the service re-reads the record it just wrote.
      if (prisma.attendance.createMany.mock.calls.length > 0) {
        return Promise.resolve({
          id: 'att-new',
          courseSessionId: wanted,
          status: 'PRESENT',
        });
      }
      return Promise.resolve(null);
    });

    return service.checkIn({ studentCode: student.studentCode }, admin('b1'));
  };

  /** The session id the scan actually recorded attendance against. */
  const targetOf = (result: any): string | undefined =>
    result.records[0]?.courseSessionId;

  // ------------------------------------------------------------------ repro

  it('the reported bug: at 09:45 local it targets the 09:30 session, not the 08:00 one that already ended', async () => {
    const ended = session('cs-ended', 'g1', '08:00', '09:00');
    const running = session('cs-running', 'g2', '09:30', '11:00');

    const result = await scanAt('09:45', [ended, running]);

    expect(targetOf(result)).toBe('cs-running');
    expect(result.state).toBe('PRESENT_RECORDED');
    expect(prisma.attendance.createMany).toHaveBeenCalledTimes(1);
    expect(
      prisma.attendance.createMany.mock.calls[0][0].data[0].courseSessionId,
    ).toBe('cs-running');
  });

  it('the same scan under the old UTC reading would have picked the finished session', async () => {
    // Documents why the fix matters: at 09:45 Algiers the UTC clock reads
    // 08:45, and "09:00" > "08:45" — so the finished 08:00-09:00 session
    // still looked un-ended. This asserts the *old* comparison was wrong,
    // and that the util no longer produces that clock.
    const utcClock = new Date(algiersLocal('09:45').toISOString().slice(11, 16));
    expect(algiersLocal('09:45').toISOString().slice(11, 16)).toBe('08:45');
    expect('09:00' > '08:45').toBe(true); // the old bug, in one line
    expect(utcClock).toBeInstanceOf(Date);

    const result = await scanAt('09:45', [
      session('cs-ended', 'g1', '08:00', '09:00'),
      session('cs-running', 'g2', '09:30', '11:00'),
    ]);
    expect(targetOf(result)).not.toBe('cs-ended');
  });

  // ------------------------------------------------- session-boundary matrix

  const only = [session('cs-1', 'g1', '09:00', '10:30')];

  it('before the session starts: allowed, targets the upcoming session', async () => {
    const result = await scanAt('08:30', only);

    expect(targetOf(result)).toBe('cs-1');
    expect(result.state).toBe('PRESENT_RECORDED');
  });

  it('exactly at session start: the session counts as in progress', async () => {
    const result = await scanAt('09:00', only);

    expect(targetOf(result)).toBe('cs-1');
    expect(result.state).toBe('PRESENT_RECORDED');
  });

  it('during the session: targets it', async () => {
    const result = await scanAt('09:45', only);

    expect(targetOf(result)).toBe('cs-1');
  });

  it('exactly at session end: the interval is half-open, so the session is over', async () => {
    const result = await scanAt('10:30', only);

    expect(result.state).toBe('SESSION_ENDED');
    expect(result.records).toEqual([]);
    expect(prisma.attendance.createMany).not.toHaveBeenCalled();
  });

  it('one minute before the end: still open', async () => {
    const result = await scanAt('10:29', only);

    expect(targetOf(result)).toBe('cs-1');
  });

  it('after the session: SESSION_ENDED and nothing is written', async () => {
    const result = await scanAt('11:00', only);

    expect(result.state).toBe('SESSION_ENDED');
    expect(prisma.attendance.createMany).not.toHaveBeenCalled();
  });

  it('after the session, when the student was already checked in: ALREADY_PRESENT, not a denial', async () => {
    const result = await scanAt('11:00', only, { alreadyPresentOn: 'cs-1' });

    expect(result.state).toBe('ALREADY_PRESENT');
    expect(targetOf(result)).toBe('cs-1');
    expect(prisma.attendance.createMany).not.toHaveBeenCalled();
  });

  // --------------------------------------------------------- multi-session

  const morningThenEvening = [
    session('cs-am', 'g1', '09:00', '10:30'),
    session('cs-pm', 'g2', '17:00', '19:00'),
  ];

  it('multiple sessions today, scanning during the first: only the first is marked', async () => {
    const result = await scanAt('09:30', morningThenEvening);

    expect(result.records).toHaveLength(1);
    expect(targetOf(result)).toBe('cs-am');
  });

  it('multiple sessions today, scanning during the second: only the second is marked', async () => {
    const result = await scanAt('17:30', morningThenEvening);

    expect(result.records).toHaveLength(1);
    expect(targetOf(result)).toBe('cs-pm');
  });

  it('multiple sessions with a gap, scanning inside the gap: targets the next upcoming one', async () => {
    const result = await scanAt('12:00', morningThenEvening);

    expect(targetOf(result)).toBe('cs-pm');
  });

  it('multiple sessions with a gap, scanning before both: targets the soonest', async () => {
    const result = await scanAt('07:00', morningThenEvening);

    expect(targetOf(result)).toBe('cs-am');
  });

  it('three sessions, scanning during the middle one: neither neighbour is touched', async () => {
    const result = await scanAt('13:30', [
      session('cs-a', 'g1', '08:00', '09:00'),
      session('cs-b', 'g2', '13:00', '14:00'),
      session('cs-c', 'g3', '18:00', '19:00'),
    ]);

    expect(result.records).toHaveLength(1);
    expect(targetOf(result)).toBe('cs-b');
  });

  it('two overlapping sessions, both in progress: exactly one is marked — the earlier-starting one', async () => {
    const result = await scanAt('10:15', [
      session('cs-early', 'g1', '10:00', '11:30'),
      session('cs-late', 'g2', '10:10', '11:00'),
    ]);

    expect(result.records).toHaveLength(1);
    expect(targetOf(result)).toBe('cs-early');
    expect(prisma.attendance.createMany).toHaveBeenCalledTimes(1);
  });

  it('an in-progress session always wins over a merely-upcoming one', async () => {
    const result = await scanAt('09:10', [
      session('cs-running', 'g1', '09:00', '10:00'),
      session('cs-soon', 'g2', '09:15', '10:15'),
    ]);

    expect(targetOf(result)).toBe('cs-running');
  });

  // ------------------------------------------------------- date boundaries

  it('queries the local calendar day, not the UTC one, just after local midnight', async () => {
    jest.useFakeTimers().setSystemTime(algiersLocal('00:30'));
    prisma.student.findFirst.mockResolvedValue(student);
    prisma.enrollment.findMany.mockResolvedValue([{ id: 'e1', groupId: 'g1' }]);
    prisma.courseSession.findMany.mockResolvedValue([]);

    const result = await service.checkIn(
      { studentCode: student.studentCode },
      admin('b1'),
    );

    // 00:30 Algiers is 23:30 UTC on the *previous* day — the old code would
    // have queried 2026-09-08.
    expect(prisma.courseSession.findMany.mock.calls[0][0].where.date).toEqual(
      new Date('2026-09-09T00:00:00.000Z'),
    );
    expect(result.date).toEqual(new Date('2026-09-09T00:00:00.000Z'));
    expect(result.state).toBe('NO_SESSION_TODAY');
  });

  it('a late-evening session is still on today, not pushed onto tomorrow', async () => {
    const result = await scanAt('23:15', [
      session('cs-night', 'g1', '23:00', '23:59'),
    ]);

    expect(targetOf(result)).toBe('cs-night');
    expect(prisma.courseSession.findMany.mock.calls[0][0].where.date).toEqual(
      new Date('2026-09-09T00:00:00.000Z'),
    );
  });

  // ------------------------------------------------------------ edge cases

  it('no session scheduled today is NO_SESSION_TODAY, distinct from SESSION_ENDED', async () => {
    const result = await scanAt('10:00', []);

    expect(result.state).toBe('NO_SESSION_TODAY');
    expect(result.records).toEqual([]);
  });

  it('a session with an inverted time range is never selected and does not crash', async () => {
    // assertValidRange blocks this on create/update; this covers a row that
    // predates that check or was edited directly in the database.
    const result = await scanAt('10:00', [
      session('cs-broken', 'g1', '14:00', '09:00'),
    ]);

    expect(result.state).toBe('SESSION_ENDED');
    expect(prisma.attendance.createMany).not.toHaveBeenCalled();
  });

  it('a broken session row does not shadow a valid session later the same day', async () => {
    const result = await scanAt('10:00', [
      session('cs-broken', 'g1', '14:00', '09:00'),
      session('cs-good', 'g2', '11:00', '12:00'),
    ]);

    expect(targetOf(result)).toBe('cs-good');
  });

  it('a zero-length session is treated as already over', async () => {
    const result = await scanAt('10:00', [
      session('cs-zero', 'g1', '10:00', '10:00'),
    ]);

    expect(result.state).toBe('SESSION_ENDED');
  });

  // ------------------------------------------- one-scan-one-session invariant

  it('preserves one-scan-one-session: four concurrent groups, one record written', async () => {
    const result = await scanAt('10:00', [
      session('cs-1', 'g1', '09:00', '11:00'),
      session('cs-2', 'g2', '09:30', '11:30'),
      session('cs-3', 'g3', '10:00', '12:00'),
      session('cs-4', 'g4', '08:00', '12:00'),
    ]);

    expect(result.records).toHaveLength(1);
    expect(prisma.attendance.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.attendance.createMany.mock.calls[0][0].data).toHaveLength(1);
  });

  it('rescanning during the same session reports ALREADY_PRESENT without a second write', async () => {
    const result = await scanAt('09:45', only, { alreadyPresentOn: 'cs-1' });

    expect(result.state).toBe('ALREADY_PRESENT');
    expect(result.records[0].wasCreated).toBe(false);
    expect(prisma.attendance.createMany).not.toHaveBeenCalled();
  });

  // ------------------------------------------------------- zone portability

  it('the same instant resolves to a different session in a different configured zone', async () => {
    // Proves the behaviour follows ACADEMY_TIMEZONE rather than a baked-in
    // offset: at 08:45 UTC, Algiers reads 09:45 (second session) while UTC
    // reads 08:45 (first session still running).
    process.env.ACADEMY_TIMEZONE = 'UTC';

    const result = await scanAt('09:45', [
      session('cs-ended', 'g1', '08:00', '09:00'),
      session('cs-running', 'g2', '09:30', '11:00'),
    ]);

    expect(targetOf(result)).toBe('cs-ended');
  });
});
