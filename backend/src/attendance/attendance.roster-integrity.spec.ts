import { Test, TestingModule } from '@nestjs/testing';

import { AttendanceService } from './attendance.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * BUG-007 regression suite.
 *
 * Soft-deleting a student does not cancel their enrollment — StudentsService.softDelete
 * only flips isDeleted — so every roster and head count that joined through Enrollment
 * kept counting them, while the students list no longer showed them. These are
 * display/count corrections only: the enrollment rows and the recorded attendance are
 * deliberately left untouched so history stays intact.
 */

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

describe('AttendanceService — soft-deleted students are off the live roster', () => {
  let service: AttendanceService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      student: { findFirst: jest.fn() },
      enrollment: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      group: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'g1', branchId: 'b1', isDeleted: false }),
      },
      courseSession: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'cs1',
          groupId: 'g1',
          date: new Date('2026-09-09'),
          startTime: '09:00',
          endTime: '10:30',
          group: {
            id: 'g1',
            name: 'Group A',
            branchId: 'b1',
            courseTerm: { courseId: 'c1', course: { name: 'English' } },
          },
          room: { name: 'Room 1' },
          teachingAssignment: {
            teacherId: 't1',
            teacher: { firstName: 'H', lastName: 'A' },
          },
        }),
        findMany: jest.fn().mockResolvedValue([]),
      },
      attendance: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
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

  it('getSessionRoster excludes soft-deleted students', async () => {
    await service.getSessionRoster('cs1', admin('b1'));

    expect(prisma.enrollment.findMany.mock.calls[0][0].where).toEqual({
      groupId: 'g1',
      status: 'ACTIVE',
      isDeleted: false,
      student: { isDeleted: false },
    });
  });

  it('getGroupHistory excludes soft-deleted students from the matrix rows', async () => {
    await service.getGroupHistory('g1', { limit: 20 }, admin('b1'));

    expect(prisma.enrollment.findMany.mock.calls[0][0].where).toEqual({
      groupId: 'g1',
      status: 'ACTIVE',
      isDeleted: false,
      student: { isDeleted: false },
    });
  });

  it("getTodayGroups does not count soft-deleted students in a group's expected head count", async () => {
    prisma.courseSession.findMany.mockResolvedValue([
      {
        id: 'cs1',
        groupId: 'g1',
        roomId: 'r1',
        date: new Date('2026-09-09'),
        startTime: '09:00',
        endTime: '10:30',
        group: {
          name: 'Group A',
          branchId: 'b1',
          courseTerm: { courseId: 'c1', course: { name: 'English' } },
        },
        room: { name: 'Room 1' },
        teachingAssignment: {
          teacherId: 't1',
          teacher: { firstName: 'H', lastName: 'A' },
        },
      },
    ]);

    await service.getTodayGroups({}, admin('b1'));

    expect(prisma.enrollment.groupBy.mock.calls[0][0].where).toEqual({
      groupId: { in: ['g1'] },
      status: 'ACTIVE',
      isDeleted: false,
      student: { isDeleted: false },
    });
  });

  it('never deletes or rewrites the enrollment rows it filters out', async () => {
    // History must survive: the fix is a read-side filter, not a data change.
    await service.getSessionRoster('cs1', admin('b1'));
    await service.getGroupHistory('g1', { limit: 20 }, admin('b1'));

    expect(prisma.enrollment.updateMany).toBeUndefined();
    expect(prisma.attendance.findMany).toHaveBeenCalled();
  });
});
