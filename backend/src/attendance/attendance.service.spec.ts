import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { AttendanceService } from './attendance.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const superAdmin = (): AuthUser => ({
  userId: 'u-super',
  email: 'super@x.com',
  role: UserRole.SUPER_ADMIN,
  branchId: null,
});

const student = {
  id: 's1',
  studentCode: 'STU_CHL_0001',
  firstName: 'Ahmed',
  lastName: 'B',
  branchId: 'b1',
  isDeleted: false,
};

describe('AttendanceService', () => {
  let service: AttendanceService;
  let prisma: any;
  const previousZone = process.env.ACADEMY_TIMEZONE;

  beforeEach(async () => {
    process.env.ACADEMY_TIMEZONE = 'Europe/Warsaw';
    // 09:15 Warsaw time (07:15 UTC) — inside the "Talented Students" morning session (09:00-10:30)
    // and before the "English" evening session (17:00-19:00) in the
    // multi-group scenarios below.
    jest.useFakeTimers().setSystemTime(new Date('2026-08-27T07:15:00.000Z'));

    prisma = {
      student: { findFirst: jest.fn() },
      enrollment: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        groupBy: jest.fn(),
      },
      group: { findFirst: jest.fn() },
      courseSession: { findMany: jest.fn(), findFirst: jest.fn() },
      attendance: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        createMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        groupBy: jest.fn(),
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
    if (previousZone === undefined) delete process.env.ACADEMY_TIMEZONE;
    else process.env.ACADEMY_TIMEZONE = previousZone;
  });

  describe('checkIn', () => {
    it('404s on an unknown or soft-deleted studentCode', async () => {
      prisma.student.findFirst.mockResolvedValue(null);

      await expect(
        service.checkIn({ studentCode: 'NOPE' }, admin('b1')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an ADMIN checking in a student from another branch', async () => {
      prisma.student.findFirst.mockResolvedValue({
        ...student,
        branchId: 'b2',
      });

      await expect(
        service.checkIn({ studentCode: student.studentCode }, admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('marks PRESENT for the session currently in progress, not other sessions later today', async () => {
      // Student enrolled in two groups: Talented Students (09:00-10:30, in
      // progress right now) and English (17:00-19:00, later today, not yet
      // started but still "not ended" — must NOT be targeted while an
      // active session exists).
      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
        { id: 'enr-english', groupId: 'g-english' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '09:00',
          endTime: '10:30',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
        {
          id: 'cs-english',
          groupId: 'g-english',
          startTime: '17:00',
          endTime: '19:00',
          status: 'SCHEDULED',
          group: { name: 'English' },
        },
      ]);
      prisma.attendance.findFirst
        .mockResolvedValueOnce(null) // existingBefore
        .mockResolvedValueOnce({
          id: 'att-talented',
          courseSessionId: 'cs-talented',
          status: 'PRESENT',
        }); // finalRecord

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.courseSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            groupId: { in: ['g-talented', 'g-english'] },
            status: 'SCHEDULED',
          }),
          include: { group: true },
        }),
      );
      expect(prisma.attendance.createMany).toHaveBeenCalledWith({
        data: [
          {
            studentId: 's1',
            enrollmentId: 'enr-talented',
            courseSessionId: 'cs-talented',
            status: 'PRESENT',
          },
        ],
        skipDuplicates: true,
      });
      expect(result.state).toBe('PRESENT_RECORDED');
      expect(result.sessionsToday).toEqual([]);
      expect(result.records).toHaveLength(1);
      expect(result.records[0].groupId).toBe('g-talented');
      expect(result.records[0].wasCreated).toBe(true);
    });

    it('a later scan during the second group session marks only that session, leaving the first untouched', async () => {
      jest.setSystemTime(new Date('2026-08-27T15:30:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
        { id: 'enr-english', groupId: 'g-english' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '09:00',
          endTime: '10:30',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
        {
          id: 'cs-english',
          groupId: 'g-english',
          startTime: '17:00',
          endTime: '19:00',
          status: 'SCHEDULED',
          group: { name: 'English' },
        },
      ]);
      prisma.attendance.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'att-english',
          courseSessionId: 'cs-english',
          status: 'PRESENT',
        });

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).toHaveBeenCalledWith({
        data: [
          {
            studentId: 's1',
            enrollmentId: 'enr-english',
            courseSessionId: 'cs-english',
            status: 'PRESENT',
          },
        ],
        skipDuplicates: true,
      });
      expect(result.state).toBe('PRESENT_RECORDED');
      expect(result.records).toHaveLength(1);
      expect(result.records[0].groupId).toBe('g-english');
    });

    it('session today but not yet started: pre-session check-in is allowed, PRESENT is created immediately', async () => {
      // 06:30 — well before the 09:00 Talented Students session opens. The
      // new attendance policy allows check-in before the session starts.
      jest.setSystemTime(new Date('2026-08-27T04:30:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '09:00',
          endTime: '10:30',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
      ]);
      prisma.attendance.findFirst
        .mockResolvedValueOnce(null) // existingBefore
        .mockResolvedValueOnce({
          id: 'att-talented',
          courseSessionId: 'cs-talented',
          status: 'PRESENT',
        }); // finalRecord

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).toHaveBeenCalledWith({
        data: [
          {
            studentId: 's1',
            enrollmentId: 'enr-talented',
            courseSessionId: 'cs-talented',
            status: 'PRESENT',
          },
        ],
        skipDuplicates: true,
      });
      expect(result.state).toBe('PRESENT_RECORDED');
      expect(result.records).toEqual([
        {
          attendanceId: 'att-talented',
          courseSessionId: 'cs-talented',
          groupId: 'g-talented',
          status: 'PRESENT',
          startTime: '09:00',
          endTime: '10:30',
          wasCreated: true,
        },
      ]);
    });

    it('a student with two sessions today, scanning before either starts, is checked into the soonest one only', async () => {
      // 06:30 — before both Talented Students (07:02) and English (17:00).
      jest.setSystemTime(new Date('2026-08-27T04:30:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
        { id: 'enr-english', groupId: 'g-english' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '07:02',
          endTime: '09:02',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
        {
          id: 'cs-english',
          groupId: 'g-english',
          startTime: '17:00',
          endTime: '19:00',
          status: 'SCHEDULED',
          group: { name: 'English' },
        },
      ]);
      prisma.attendance.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'att-talented',
          courseSessionId: 'cs-talented',
          status: 'PRESENT',
        });

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).toHaveBeenCalledWith({
        data: [
          {
            studentId: 's1',
            enrollmentId: 'enr-talented',
            courseSessionId: 'cs-talented',
            status: 'PRESENT',
          },
        ],
        skipDuplicates: true,
      });
      expect(result.records).toHaveLength(1);
      expect(result.records[0].groupId).toBe('g-talented');
    });

    it('session today already ended, with another session later today not yet started: targets the upcoming one, not SESSION_ENDED', async () => {
      // 12:00 — Talented Students (09:00-10:30) already ended, English
      // (17:00-19:00) has not started yet. The ended session must not block
      // pre-session check-in for the still-eligible one.
      jest.setSystemTime(new Date('2026-08-27T10:00:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
        { id: 'enr-english', groupId: 'g-english' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '09:00',
          endTime: '10:30',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
        {
          id: 'cs-english',
          groupId: 'g-english',
          startTime: '17:00',
          endTime: '19:00',
          status: 'SCHEDULED',
          group: { name: 'English' },
        },
      ]);
      prisma.attendance.findFirst
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'att-english',
          courseSessionId: 'cs-english',
          status: 'PRESENT',
        });

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).toHaveBeenCalledWith({
        data: [
          {
            studentId: 's1',
            enrollmentId: 'enr-english',
            courseSessionId: 'cs-english',
            status: 'PRESENT',
          },
        ],
        skipDuplicates: true,
      });
      expect(result.state).toBe('PRESENT_RECORDED');
      expect(result.records).toHaveLength(1);
      expect(result.records[0].groupId).toBe('g-english');
    });

    it('the only session today has already ended, and the student was never checked in: SESSION_ENDED, no attendance created', async () => {
      // 09:30 — the 07:02-09:02 session ended half an hour ago, and there is
      // no other session today.
      jest.setSystemTime(new Date('2026-08-27T07:30:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '07:02',
          endTime: '09:02',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
      ]);
      prisma.attendance.findFirst.mockResolvedValue(null); // no existing record on any of today's ended sessions

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).not.toHaveBeenCalled();
      expect(result.records).toEqual([]);
      expect(result.state).toBe('SESSION_ENDED');
      expect(result.sessionsToday).toEqual([
        {
          groupId: 'g-talented',
          groupName: 'Talented Students',
          courseSessionId: 'cs-talented',
          startTime: '07:02',
          endTime: '09:02',
          upcoming: false,
        },
      ]);
    });

    it('the only session today has already ended, but the student was already checked in beforehand: ALREADY_PRESENT, not a misleading SESSION_ENDED denial', async () => {
      // 09:30 — session ended, but the student was marked PRESENT earlier
      // (manually, or by an earlier scan) while it was still open. A scan
      // now must recognize that existing record instead of implying nothing
      // was ever recorded for them today.
      jest.setSystemTime(new Date('2026-08-27T07:30:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '07:02',
          endTime: '09:02',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
      ]);
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att-talented',
        courseSessionId: 'cs-talented',
        status: 'PRESENT',
      });

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).not.toHaveBeenCalled();
      expect(result.state).toBe('ALREADY_PRESENT');
      expect(result.records).toEqual([
        {
          attendanceId: 'att-talented',
          courseSessionId: 'cs-talented',
          groupId: 'g-talented',
          status: 'PRESENT',
          startTime: '07:02',
          endTime: '09:02',
          wasCreated: false,
        },
      ]);
    });

    it('genuinely no session scheduled today is reported as NO_SESSION_TODAY, distinct from SESSION_ENDED', async () => {
      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([]);

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(result.records).toEqual([]);
      expect(result.state).toBe('NO_SESSION_TODAY');
      expect(result.sessionsToday).toEqual([]);
      expect(prisma.attendance.createMany).not.toHaveBeenCalled();
    });

    it('a student already marked PRESENT manually for the active session is recognized by a scan — no duplicate, ALREADY_PRESENT', async () => {
      // Simulates: admin manually marks the student present via the roster
      // UI (creating the Attendance row directly), then the student scans
      // their card during that same still-active session.
      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '09:00',
          endTime: '10:30',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
      ]);
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att-talented',
        courseSessionId: 'cs-talented',
        status: 'PRESENT',
      }); // existingBefore and finalRecord both hit the same already-created row

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).not.toHaveBeenCalled();
      expect(result.state).toBe('ALREADY_PRESENT');
      expect(result.records[0].wasCreated).toBe(false);
    });

    it('a student already marked PRESENT manually for a pre-session (not yet started) session is recognized by a scan — ALREADY_PRESENT, not "session not active"', async () => {
      // 06:30 — before the 07:02 session starts. Admin manually marked the
      // student PRESENT earlier; the student's own scan before start must
      // recognize the existing record instead of being told there's no
      // active session.
      jest.setSystemTime(new Date('2026-08-27T04:30:00.000Z'));

      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr-talented', groupId: 'g-talented' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          startTime: '07:02',
          endTime: '09:02',
          status: 'SCHEDULED',
          group: { name: 'Talented Students' },
        },
      ]);
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att-talented',
        courseSessionId: 'cs-talented',
        status: 'PRESENT',
      });

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(prisma.attendance.createMany).not.toHaveBeenCalled();
      expect(result.state).toBe('ALREADY_PRESENT');
      expect(result.records[0].wasCreated).toBe(false);
      expect(result.records[0].groupId).toBe('g-talented');
    });

    it('excludes cancelled and cross-branch/deleted-group sessions from the query itself', async () => {
      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([
        { id: 'enr1', groupId: 'g1' },
      ]);
      prisma.courseSession.findMany.mockResolvedValue([]);

      await service.checkIn({ studentCode: student.studentCode }, admin('b1'));

      expect(prisma.courseSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'SCHEDULED',
            isDeleted: false,
            group: expect.objectContaining({
              isDeleted: false,
              branchId: 'b1',
            }),
          }),
        }),
      );
    });

    it('returns no records when the student has no active enrollments', async () => {
      prisma.student.findFirst.mockResolvedValue(student);
      prisma.enrollment.findMany.mockResolvedValue([]);

      const result = await service.checkIn(
        { studentCode: student.studentCode },
        admin('b1'),
      );

      expect(result.records).toEqual([]);
      expect(prisma.courseSession.findMany).not.toHaveBeenCalled();
    });
  });

  describe('cancel', () => {
    it('cancel sets status to CANCELLED with audit fields and never deletes the row', async () => {
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att1',
        status: 'PRESENT',
        student: { branchId: 'b1' },
      });
      prisma.attendance.update.mockResolvedValue({
        id: 'att1',
        status: 'CANCELLED',
      });

      await service.cancel('att1', { reason: 'left early' }, admin('b1'));

      expect(prisma.attendance.update).toHaveBeenCalledWith({
        where: { id: 'att1' },
        data: expect.objectContaining({
          status: 'CANCELLED',
          cancelledById: 'u1',
          cancellationReason: 'left early',
        }),
      });
    });

    it('rejects an ADMIN cancelling attendance for a student from another branch', async () => {
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att1',
        status: 'PRESENT',
        student: { branchId: 'b2' },
      });

      await expect(
        service.cancel('att1', {}, admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.attendance.update).not.toHaveBeenCalled();
    });
  });

  describe('getTodayGroups', () => {
    it('excludes groups with no session today', async () => {
      prisma.courseSession.findMany.mockResolvedValue([]);

      const result = await service.getTodayGroups({}, admin('b1'));

      expect(result).toEqual([]);
      expect(prisma.courseSession.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            status: 'SCHEDULED',
            isDeleted: false,
            group: expect.objectContaining({ branchId: 'b1' }),
          }),
        }),
      );
    });

    it('returns one row per session today with course/teacher/room and counts', async () => {
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-talented',
          groupId: 'g-talented',
          roomId: 'r1',
          startTime: '09:00',
          endTime: '10:30',
          date: new Date('2026-08-27'),
          group: {
            name: 'Talented Students',
            branchId: 'b1',
            courseTerm: { courseId: 'c1', course: { name: 'Math' } },
          },
          room: { name: 'Room 1' },
          teachingAssignment: {
            teacherId: 't1',
            teacher: { firstName: 'Sara', lastName: 'K' },
          },
        },
      ]);
      prisma.enrollment.groupBy.mockResolvedValue([
        { groupId: 'g-talented', _count: 5 },
      ]);
      prisma.attendance.groupBy.mockResolvedValue([
        { courseSessionId: 'cs-talented', _count: 2 },
      ]);

      const result = await service.getTodayGroups({}, admin('b1'));

      expect(result).toEqual([
        expect.objectContaining({
          sessionId: 'cs-talented',
          groupId: 'g-talented',
          groupName: 'Talented Students',
          courseName: 'Math',
          teacherName: 'Sara K',
          roomName: 'Room 1',
          studentCount: 5,
          presentCount: 2,
        }),
      ]);
    });

    it('ADMIN with no branch assigned sees nothing, without querying', async () => {
      const result = await service.getTodayGroups(
        {},
        {
          userId: 'u2',
          email: 'x@x.com',
          role: UserRole.ADMIN,
          branchId: null,
        },
      );

      expect(result).toEqual([]);
      expect(prisma.courseSession.findMany).not.toHaveBeenCalled();
    });

    it('SUPER_ADMIN without branchId sees every branch (no branch filter applied)', async () => {
      prisma.courseSession.findMany.mockResolvedValue([]);

      await service.getTodayGroups({}, superAdmin());

      const call = prisma.courseSession.findMany.mock.calls[0][0];
      expect(call.where.group.branchId).toBeUndefined();
    });
  });

  describe('getSessionRoster', () => {
    it('lists every actively enrolled student, defaulting status to null when never scanned/marked', async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        startTime: '09:00',
        endTime: '10:30',
        date: new Date('2026-08-27'),
        group: {
          branchId: 'b1',
          name: 'G1',
          courseTerm: { course: { name: 'Math' } },
        },
        room: { name: 'Room 1' },
        teachingAssignment: { teacher: { firstName: 'Sara', lastName: 'K' } },
      });
      prisma.enrollment.findMany.mockResolvedValue([
        {
          id: 'enr1',
          studentId: 's1',
          student: {
            id: 's1',
            studentCode: 'STU1',
            firstName: 'Ahmed',
            lastName: 'A',
          },
        },
        {
          id: 'enr2',
          studentId: 's2',
          student: {
            id: 's2',
            studentCode: 'STU2',
            firstName: 'Sara',
            lastName: 'B',
          },
        },
      ]);
      prisma.attendance.findMany.mockResolvedValue([
        { id: 'att1', studentId: 's1', status: 'PRESENT', note: null },
      ]);

      const result = await service.getSessionRoster('cs1', admin('b1'));

      expect(result.students).toEqual([
        expect.objectContaining({ studentId: 's1', status: 'PRESENT' }),
        expect.objectContaining({
          studentId: 's2',
          status: null,
          attendanceId: null,
        }),
      ]);
    });

    it('404s on an unknown session', async () => {
      prisma.courseSession.findFirst.mockResolvedValue(null);

      await expect(
        service.getSessionRoster('nope', admin('b1')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an ADMIN viewing a session in another branch', async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        group: { branchId: 'b2' },
      });

      await expect(
        service.getSessionRoster('cs1', admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('markAttendance', () => {
    const dto = {
      courseSessionId: 'cs1',
      studentId: 's1',
      status: 'PRESENT' as const,
    };

    it('creates a new PRESENT record when none exists', async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        group: { branchId: 'b1' },
      });
      prisma.enrollment.findFirst.mockResolvedValue({ id: 'enr1' });
      prisma.attendance.findFirst.mockResolvedValue(null);
      prisma.attendance.create.mockResolvedValue({
        id: 'att1',
        status: 'PRESENT',
      });

      const result = await service.markAttendance(dto, admin('b1'));

      expect(prisma.attendance.create).toHaveBeenCalledWith({
        data: {
          studentId: 's1',
          enrollmentId: 'enr1',
          courseSessionId: 'cs1',
          status: 'PRESENT',
          note: undefined,
        },
      });
      expect(result.wasCreated).toBe(true);
    });

    it('is idempotent: marking the same status again with no note change makes no write', async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        group: { branchId: 'b1' },
      });
      prisma.enrollment.findFirst.mockResolvedValue({ id: 'enr1' });
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att1',
        status: 'PRESENT',
        note: null,
      });

      const result = await service.markAttendance(dto, admin('b1'));

      expect(prisma.attendance.create).not.toHaveBeenCalled();
      expect(prisma.attendance.update).not.toHaveBeenCalled();
      expect(result.wasCreated).toBe(false);
    });

    it('updates an existing record when the status changes (e.g. PRESENT -> ABSENT)', async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        group: { branchId: 'b1' },
      });
      prisma.enrollment.findFirst.mockResolvedValue({ id: 'enr1' });
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att1',
        status: 'PRESENT',
        note: null,
      });
      prisma.attendance.update.mockResolvedValue({
        id: 'att1',
        status: 'ABSENT',
      });

      const result = await service.markAttendance(
        { ...dto, status: 'ABSENT' },
        admin('b1'),
      );

      expect(prisma.attendance.update).toHaveBeenCalledWith({
        where: { id: 'att1' },
        data: { status: 'ABSENT' },
      });
      expect(result.wasCreated).toBe(false);
    });

    it("404s when the student is not actively enrolled in the session's group", async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        group: { branchId: 'b1' },
      });
      prisma.enrollment.findFirst.mockResolvedValue(null);

      await expect(
        service.markAttendance(dto, admin('b1')),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.attendance.create).not.toHaveBeenCalled();
    });

    it("marking a student PRESENT in one group never touches another group's session", async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs-talented',
        groupId: 'g-talented',
        group: { branchId: 'b1' },
      });
      prisma.enrollment.findFirst.mockResolvedValue({ id: 'enr-talented' });
      prisma.attendance.findFirst.mockResolvedValue(null);
      prisma.attendance.create.mockResolvedValue({
        id: 'att1',
        status: 'PRESENT',
      });

      await service.markAttendance(
        { courseSessionId: 'cs-talented', studentId: 's1', status: 'PRESENT' },
        admin('b1'),
      );

      expect(prisma.attendance.findFirst).toHaveBeenCalledWith({
        where: {
          studentId: 's1',
          courseSessionId: 'cs-talented',
          isDeleted: false,
        },
      });
      expect(prisma.attendance.update).not.toHaveBeenCalled();
    });

    it('rejects an ADMIN marking attendance for a session in another branch', async () => {
      prisma.courseSession.findFirst.mockResolvedValue({
        id: 'cs1',
        groupId: 'g1',
        group: { branchId: 'b2' },
      });

      await expect(
        service.markAttendance(dto, admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('updateNote', () => {
    it('updates only the note field on the attendance record', async () => {
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att1',
        student: { branchId: 'b1' },
      });
      prisma.attendance.update.mockResolvedValue({
        id: 'att1',
        note: 'Left early',
      });

      const result = await service.updateNote(
        'att1',
        { note: 'Left early' },
        admin('b1'),
      );

      expect(prisma.attendance.update).toHaveBeenCalledWith({
        where: { id: 'att1' },
        data: { note: 'Left early' },
      });
      expect(result.note).toBe('Left early');
    });

    it('404s on an unknown attendance record', async () => {
      prisma.attendance.findFirst.mockResolvedValue(null);

      await expect(
        service.updateNote('nope', { note: 'x' }, admin('b1')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an ADMIN editing a note for a student in another branch', async () => {
      prisma.attendance.findFirst.mockResolvedValue({
        id: 'att1',
        student: { branchId: 'b2' },
      });

      await expect(
        service.updateNote('att1', { note: 'x' }, admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('getGroupHistory', () => {
    it('builds a student x session-date matrix with statuses and notes', async () => {
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        name: 'G1',
        branchId: 'b1',
      });
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-2',
          date: new Date('2026-08-25'),
          startTime: '09:00',
          endTime: '10:30',
        },
        {
          id: 'cs-1',
          date: new Date('2026-08-20'),
          startTime: '09:00',
          endTime: '10:30',
        },
      ]);
      prisma.enrollment.findMany.mockResolvedValue([
        {
          studentId: 's1',
          student: {
            id: 's1',
            studentCode: 'STU1',
            firstName: 'Ahmed',
            lastName: 'A',
          },
        },
      ]);
      prisma.attendance.findMany.mockResolvedValue([
        {
          studentId: 's1',
          courseSessionId: 'cs-1',
          id: 'att1',
          status: 'PRESENT',
          note: null,
        },
        {
          studentId: 's1',
          courseSessionId: 'cs-2',
          id: 'att2',
          status: 'ABSENT',
          note: 'Sick',
        },
      ]);

      const result = await service.getGroupHistory('g1', {}, admin('b1'));

      // Oldest -> newest column order.
      expect(result.sessions.map((s: any) => s.id)).toEqual(['cs-1', 'cs-2']);
      expect(result.students[0].records).toEqual([
        expect.objectContaining({ sessionId: 'cs-1', status: 'PRESENT' }),
        expect.objectContaining({
          sessionId: 'cs-2',
          status: 'ABSENT',
          note: 'Sick',
        }),
      ]);
    });

    it('queries sessions without a status filter so cancelled sessions stay in history', async () => {
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        name: 'G1',
        branchId: 'b1',
      });
      prisma.courseSession.findMany.mockResolvedValue([]);
      prisma.enrollment.findMany.mockResolvedValue([]);

      await service.getGroupHistory('g1', {}, admin('b1'));

      const where = prisma.courseSession.findMany.mock.calls[0][0].where;
      expect(where).toEqual({ groupId: 'g1', isDeleted: false });
      expect(where).not.toHaveProperty('status');
    });

    it('keeps a CANCELLED but non-deleted session and its PRESENT record in history', async () => {
      // Cancelling a session only flips CourseSession.status; the session row
      // and the attendance recorded against it are never deleted, so both must
      // still surface in the historical view.
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        name: 'G1',
        branchId: 'b1',
      });
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-cancelled',
          date: new Date('2026-08-31'),
          startTime: '09:00',
          endTime: '10:00',
          status: 'CANCELLED',
          isDeleted: false,
        },
      ]);
      prisma.enrollment.findMany.mockResolvedValue([
        {
          studentId: 's1',
          student: {
            id: 's1',
            studentCode: 'STU1',
            firstName: 'Ahmed',
            lastName: 'A',
          },
        },
      ]);
      prisma.attendance.findMany.mockResolvedValue([
        {
          studentId: 's1',
          courseSessionId: 'cs-cancelled',
          id: 'att1',
          status: 'PRESENT',
          note: null,
        },
      ]);

      const result = await service.getGroupHistory('g1', {}, admin('b1'));

      expect(result.sessions.map((s: any) => s.id)).toEqual(['cs-cancelled']);
      expect(prisma.attendance.findMany.mock.calls[0][0].where).toEqual({
        courseSessionId: { in: ['cs-cancelled'] },
        isDeleted: false,
      });
      expect(result.students).toHaveLength(1);
      expect(result.students[0].studentId).toBe('s1');
      expect(result.students[0].records).toEqual([
        expect.objectContaining({
          sessionId: 'cs-cancelled',
          attendanceId: 'att1',
          status: 'PRESENT',
        }),
      ]);
    });

    it('does not invent an attendance record for a student who never scanned', async () => {
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        name: 'G1',
        branchId: 'b1',
      });
      prisma.courseSession.findMany.mockResolvedValue([
        {
          id: 'cs-1',
          date: new Date('2026-08-20'),
          startTime: '09:00',
          endTime: '10:30',
        },
      ]);
      prisma.enrollment.findMany.mockResolvedValue([
        {
          studentId: 's2',
          student: {
            id: 's2',
            studentCode: 'STU2',
            firstName: 'Sara',
            lastName: 'B',
          },
        },
      ]);
      prisma.attendance.findMany.mockResolvedValue([]);

      const result = await service.getGroupHistory('g1', {}, admin('b1'));

      expect(result.students[0].records).toEqual([
        { sessionId: 'cs-1', attendanceId: null, status: null, note: null },
      ]);
      expect(prisma.attendance.create).not.toHaveBeenCalled();
      expect(prisma.attendance.createMany).not.toHaveBeenCalled();
    });

    it('404s on an unknown group', async () => {
      prisma.group.findFirst.mockResolvedValue(null);

      await expect(
        service.getGroupHistory('nope', {}, admin('b1')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an ADMIN viewing history for a group in another branch', async () => {
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        name: 'G1',
        branchId: 'b2',
      });

      await expect(
        service.getGroupHistory('g1', {}, admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
