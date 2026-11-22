import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException, ConflictException } from '@nestjs/common';

import { CourseSessionsService } from './course-sessions.service';
import { PrismaService } from '../prisma/prisma.service';
import { TeachingAssignmentsService } from '../teaching-assignments/teaching-assignments.service';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * P2-002, P2-003 and P2-004 regression suite.
 *
 * P2-003: session creation used to be two calls from the browser — resolve the
 * teacher+subject+group assignment, then create the session. When the second call
 * failed on a room clash, the assignment the first had just created stayed behind,
 * silently widening the group's teacher/module matrix on every failed attempt.
 * The triple is now resolved inside the session's own transaction.
 *
 * P2-002: that find-or-create can collide with a concurrent one on the unique
 * triple. The collision aborts the transaction, so the whole thing is retried and
 * the retry reads the winner's row instead of surfacing a raw 500.
 *
 * P2-004: neither creation path ever checked the Subject's state, so a session
 * could be booked on a retired module.
 */

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const uniqueViolation = () =>
  new Prisma.PrismaClientKnownRequestError('duplicate', {
    code: 'P2002',
    clientVersion: 'test',
  });

const baseAssignment = {
  id: 'ta1',
  groupId: 'g1',
  teacherId: 't1',
  subjectId: 's1',
  isDeleted: false,
  group: {
    id: 'g1',
    branchId: 'b1',
    isDeleted: false,
    isActive: true,
    courseTerm: {
      isDeleted: false,
      course: { isDeleted: false, isActive: true },
    },
  },
  teacher: { id: 't1', isDeleted: false, isActive: true },
  subject: { id: 's1', isDeleted: false, isActive: true },
};

const triplePayload = {
  teacherId: 't1',
  subjectId: 's1',
  groupId: 'g1',
  roomId: 'r1',
  date: '2026-09-10',
  startTime: '09:00',
  endTime: '10:30',
};

describe('CourseSessionsService.create — atomicity and preconditions', () => {
  let service: CourseSessionsService;
  let prisma: any;
  let tx: any;
  let assignments: { resolveForSessionWithin: jest.Mock };

  beforeEach(async () => {
    const teachingAssignment = {
      findFirst: jest.fn().mockResolvedValue(baseAssignment),
    };
    const teacherSubject = {
      findUnique: jest
        .fn()
        .mockResolvedValue({ teacherId: 't1', subjectId: 's1' }),
    };
    const room = {
      findFirst: jest.fn().mockResolvedValue({
        id: 'r1',
        branchId: 'b1',
        isDeleted: false,
        isActive: true,
      }),
    };

    tx = {
      courseSession: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'cs1' }),
      },
      teachingAssignment,
      teacherSubject,
      room,
    };
    prisma = {
      teachingAssignment,
      teacherSubject,
      room,
      courseSession: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };
    assignments = {
      resolveForSessionWithin: jest
        .fn()
        .mockResolvedValue({ assignment: baseAssignment, branchId: 'b1' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        CourseSessionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: TeachingAssignmentsService, useValue: assignments },
      ],
    }).compile();

    service = module.get<CourseSessionsService>(CourseSessionsService);
  });

  // ------------------------------------------------------------- selector

  it('accepts the teacher+subject+group triple', async () => {
    await expect(
      service.create(triplePayload as any, admin('b1')),
    ).resolves.toEqual({ id: 'cs1' });
    expect(assignments.resolveForSessionWithin).toHaveBeenCalled();
  });

  it('still accepts an existing teachingAssignmentId', async () => {
    await expect(
      service.create(
        {
          teachingAssignmentId: 'ta1',
          roomId: 'r1',
          date: '2026-09-10',
          startTime: '09:00',
          endTime: '10:30',
        } as any,
        admin('b1'),
      ),
    ).resolves.toEqual({ id: 'cs1' });
    expect(assignments.resolveForSessionWithin).not.toHaveBeenCalled();
  });

  it('rejects a request that supplies neither selector', async () => {
    await expect(
      service.create(
        { roomId: 'r1', date: '2026-09-10', startTime: '09:00', endTime: '10:30' } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects a request that supplies both selectors', async () => {
    await expect(
      service.create(
        { ...triplePayload, teachingAssignmentId: 'ta1' } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an incomplete triple rather than silently ignoring part of it', async () => {
    await expect(
      service.create(
        {
          teacherId: 't1',
          groupId: 'g1',
          roomId: 'r1',
          date: '2026-09-10',
          startTime: '09:00',
          endTime: '10:30',
        } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  // -------------------------------------------------------------- P2-003

  it('resolves the assignment inside the same transaction as the session insert', async () => {
    await service.create(triplePayload as any, admin('b1'));

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    // The tx client, not the request-scoped client, is what the resolve got —
    // that is what makes the rollback cover a newly created assignment.
    expect(assignments.resolveForSessionWithin.mock.calls[0][0]).toBe(tx);
  });

  it('a room clash unwinds the transaction, so a just-provisioned assignment cannot survive', async () => {
    tx.courseSession.findMany.mockResolvedValue([
      { id: 'other', startTime: '09:00', endTime: '11:00' },
    ]);

    await expect(
      service.create(triplePayload as any, admin('b1')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.courseSession.create).not.toHaveBeenCalled();
  });

  it('an invalid time range is rejected before any transaction is opened', async () => {
    await expect(
      service.create(
        { ...triplePayload, startTime: '11:00', endTime: '09:00' } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------- P2-002

  it('retries a unique violation from the assignment insert and converges', async () => {
    let call = 0;
    prisma.$transaction.mockImplementation(async (cb: any) => {
      call++;
      if (call === 1) throw uniqueViolation();
      return cb(tx);
    });

    await expect(
      service.create(triplePayload as any, admin('b1')),
    ).resolves.toEqual({ id: 'cs1' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('does not retry a genuine business rejection', async () => {
    assignments.resolveForSessionWithin.mockRejectedValue(
      new BadRequestException('This teacher is not registered to teach this subject'),
    );

    await expect(
      service.create(triplePayload as any, admin('b1')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
  });

  // -------------------------------------------------------------- P2-004

  it('rejects a session on a soft-deleted subject', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...baseAssignment,
      subject: { id: 's1', isDeleted: true, isActive: true },
    });

    await expect(
      service.create(
        { teachingAssignmentId: 'ta1', roomId: 'r1', date: '2026-09-10', startTime: '09:00', endTime: '10:30' } as any,
        admin('b1'),
      ),
    ).rejects.toThrow(/Subject is deleted/);
  });

  it('rejects a session on an inactive subject', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...baseAssignment,
      subject: { id: 's1', isDeleted: false, isActive: false },
    });

    await expect(
      service.create(
        { teachingAssignmentId: 'ta1', roomId: 'r1', date: '2026-09-10', startTime: '09:00', endTime: '10:30' } as any,
        admin('b1'),
      ),
    ).rejects.toThrow(/Subject is not active/);
  });

  it('rejects a stale assignment whose teacher no longer holds the subject', async () => {
    // The assignment row outlives the qualification that justified it; revoking a
    // teacher's subject must stop new bookings without touching past sessions.
    prisma.teacherSubject.findUnique.mockResolvedValue(null);

    await expect(
      service.create(
        { teachingAssignmentId: 'ta1', roomId: 'r1', date: '2026-09-10', startTime: '09:00', endTime: '10:30' } as any,
        admin('b1'),
      ),
    ).rejects.toThrow(/not registered to teach this subject/);
  });

  it('the triple path gets the same subject and qualification checks', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...baseAssignment,
      subject: { id: 's1', isDeleted: true, isActive: true },
    });

    await expect(
      service.create(triplePayload as any, admin('b1')),
    ).rejects.toThrow(/Subject is deleted/);
  });

  // -------------------------------------------------------------- BUG-009

  it('excludes sessions of soft-deleted groups from every conflict check', async () => {
    await service.create(triplePayload as any, admin('b1'));

    const wheres = tx.courseSession.findMany.mock.calls.map(
      (c: any[]) => c[0].where,
    );
    expect(wheres).toHaveLength(3); // group, room, teacher
    for (const where of wheres) {
      expect(where.group).toEqual({ isDeleted: false });
    }
  });
});
