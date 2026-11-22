import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';

import { SchedulesService } from './schedules.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * P2-005 and BUG-009 regression suite.
 *
 * Schedules and CourseSessions each carried their own copy of the "is this
 * assignment still usable" checks, and the copies had drifted: the Schedule one
 * looked only at the group and the teacher, so a recurring weekly slot could be
 * created for a soft-deleted or inactive course that the Session path correctly
 * refused — and a Schedule outlives the individual sessions generated from it.
 * Both now call the same helper.
 */

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const usableAssignment = {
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

const payload = {
  teachingAssignmentId: 'ta1',
  roomId: 'r1',
  dayOfWeek: 1,
  startTime: '09:00',
  endTime: '10:30',
};

describe('SchedulesService — validation parity with sessions', () => {
  let service: SchedulesService;
  let prisma: any;
  let tx: any;

  beforeEach(async () => {
    tx = {
      schedule: {
        findMany: jest.fn().mockResolvedValue([]),
        create: jest.fn().mockResolvedValue({ id: 'sch1' }),
      },
    };
    prisma = {
      teachingAssignment: {
        findFirst: jest.fn().mockResolvedValue(usableAssignment),
      },
      teacherSubject: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ teacherId: 't1', subjectId: 's1' }),
      },
      room: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'r1',
          branchId: 'b1',
          isDeleted: false,
          isActive: true,
        }),
      },
      schedule: { findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn() },
      $transaction: jest.fn((cb: any) => cb(tx)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SchedulesService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<SchedulesService>(SchedulesService);
  });

  const create = () => service.create(payload as any, admin('b1'));

  it('creates a schedule when every precondition holds', async () => {
    await expect(create()).resolves.toEqual({ id: 'sch1' });
  });

  // ------------------------------------------------------- newly enforced

  it('rejects a schedule for a soft-deleted course', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...usableAssignment,
      group: {
        ...usableAssignment.group,
        courseTerm: {
          isDeleted: false,
          course: { isDeleted: true, isActive: true },
        },
      },
    });

    await expect(create()).rejects.toThrow(/Course is deleted/);
  });

  it('rejects a schedule for an inactive course', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...usableAssignment,
      group: {
        ...usableAssignment.group,
        courseTerm: {
          isDeleted: false,
          course: { isDeleted: false, isActive: false },
        },
      },
    });

    await expect(create()).rejects.toThrow(/Course is not active/);
  });

  it('rejects a schedule for a soft-deleted course term', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...usableAssignment,
      group: {
        ...usableAssignment.group,
        courseTerm: {
          isDeleted: true,
          course: { isDeleted: false, isActive: true },
        },
      },
    });

    await expect(create()).rejects.toThrow(/Course is deleted/);
  });

  it('rejects a schedule on a soft-deleted subject', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...usableAssignment,
      subject: { id: 's1', isDeleted: true, isActive: true },
    });

    await expect(create()).rejects.toThrow(/Subject is deleted/);
  });

  it('rejects a schedule whose teacher no longer holds the subject', async () => {
    prisma.teacherSubject.findUnique.mockResolvedValue(null);

    await expect(create()).rejects.toThrow(
      /not registered to teach this subject/,
    );
  });

  // ----------------------------------------------------- already enforced

  it('still rejects a soft-deleted group', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...usableAssignment,
      group: { ...usableAssignment.group, isDeleted: true },
    });

    await expect(create()).rejects.toThrow(/Group is deleted/);
  });

  it('still rejects an inactive teacher', async () => {
    prisma.teachingAssignment.findFirst.mockResolvedValue({
      ...usableAssignment,
      teacher: { id: 't1', isDeleted: false, isActive: false },
    });

    await expect(create()).rejects.toThrow(/Teacher is not active/);
  });

  it('still rejects a room from another branch', async () => {
    prisma.room.findFirst.mockResolvedValue({
      id: 'r1',
      branchId: 'b2',
      isDeleted: false,
      isActive: true,
    });

    await expect(create()).rejects.toBeInstanceOf(BadRequestException);
  });

  // ------------------------------------------------------------- BUG-009

  it('ignores schedules of soft-deleted groups in every conflict check', async () => {
    await create();

    const wheres = tx.schedule.findMany.mock.calls.map(
      (c: any[]) => c[0].where,
    );
    expect(wheres).toHaveLength(3); // group, room, teacher
    for (const where of wheres) {
      expect(where.group).toEqual({ isDeleted: false });
    }
  });
});
