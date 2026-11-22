import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { GroupsService } from './groups.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

describe('GroupsService', () => {
  let service: GroupsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      group: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      branch: { findFirst: jest.fn() },
      courseTerm: { findFirst: jest.fn() },
      enrollment: {
        findMany: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        deleteMany: jest.fn(),
      },
      attendance: { deleteMany: jest.fn(), updateMany: jest.fn() },
      teacher: { findMany: jest.fn().mockResolvedValue([]) },
      teacherSubject: { findMany: jest.fn().mockResolvedValue([]) },
      teachingAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn(),
        updateMany: jest.fn(),
      },
      // Supports both Prisma transaction forms: the array form used by softDelete,
      // and the interactive callback form that create/update now use so the group
      // row and its teacher assignments commit together (BUG-008). The same mock
      // object stands in for the transaction client.
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [GroupsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<GroupsService>(GroupsService);
  });

  it('rejects opening a group under a soft-deleted course', async () => {
    prisma.branch.findFirst.mockResolvedValue({
      id: 'b1',
      isActive: true,
      isDeleted: false,
    });
    prisma.courseTerm.findFirst.mockResolvedValue({
      id: 't1',
      isDeleted: false,
      course: { isDeleted: true, isActive: true },
    });

    await expect(
      service.create(
        { courseTermId: 't1', name: 'Group A' } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.group.create).not.toHaveBeenCalled();
  });

  it('rejects opening a group under an inactive course', async () => {
    prisma.branch.findFirst.mockResolvedValue({
      id: 'b1',
      isActive: true,
      isDeleted: false,
    });
    prisma.courseTerm.findFirst.mockResolvedValue({
      id: 't1',
      isDeleted: false,
      course: { isDeleted: false, isActive: false },
    });

    await expect(
      service.create(
        { courseTermId: 't1', name: 'Group A' } as any,
        admin('b1'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects an ADMIN fetching a group from another branch', async () => {
    prisma.group.findFirst.mockResolvedValue({
      id: 'g1',
      branchId: 'b2',
      isDeleted: false,
    });

    await expect(service.findById('g1', admin('b1'))).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('returns the database roster count with each listed group, independent of a client enrollment page', async () => {
    prisma.group.findMany.mockResolvedValue([
      {
        id: 'g101',
        branchId: 'b1',
        name: 'Later enrollment group',
        _count: { enrollments: 2 },
      },
    ]);
    prisma.group.count.mockResolvedValue(1);

    const result = await service.findAll({ page: 1, limit: 20 }, admin('b1'));

    expect(result.data).toEqual([
      expect.objectContaining({ id: 'g101', activeStudentCount: 2 }),
    ]);
    expect(prisma.group.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          _count: {
            select: {
              enrollments: {
                where: {
                  status: 'ACTIVE',
                  isDeleted: false,
                  student: { isDeleted: false },
                },
              },
            },
          },
        },
      }),
    );
  });

  it('only lists ACTIVE, non-deleted enrollments of non-deleted students', async () => {
    prisma.group.findFirst.mockResolvedValue({
      id: 'g1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.enrollment.findMany.mockResolvedValue([]);

    await service.listStudents('g1', admin('b1'));

    // student.isDeleted was added in Phase 3: soft-deleting a student does not
    // cancel their enrollment, so without it a deleted student stayed on the live
    // roster while being absent from the students list (BUG-007).
    expect(prisma.enrollment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          groupId: 'g1',
          isDeleted: false,
          status: 'ACTIVE',
          student: { isDeleted: false },
        },
      }),
    );
  });

  it("returns each roster student's own branchId", async () => {
    prisma.group.findFirst.mockResolvedValue({
      id: 'g1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.enrollment.findMany.mockResolvedValue([
      {
        id: 'e1',
        status: 'ACTIVE',
        enrolledAt: new Date('2026-01-01T00:00:00Z'),
        student: {
          id: 's1',
          studentCode: 'STU_0001',
          firstName: 'A',
          lastName: 'B',
          branchId: 'b1',
        },
      },
    ]);

    const rows = await service.listStudents('g1', admin('b1'));

    expect(prisma.enrollment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          student: {
            select: expect.objectContaining({ branchId: true }),
          },
        },
      }),
    );
    expect(rows).toEqual([
      expect.objectContaining({
        enrollmentId: 'e1',
        studentId: 's1',
        branchId: 'b1',
      }),
    ]);
  });

  describe('softDelete', () => {
    beforeEach(() => {
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        branchId: 'b1',
        isDeleted: false,
      });
      prisma.group.update.mockResolvedValue({
        id: 'g1',
        branchId: 'b1',
        isDeleted: true,
        isActive: false,
      });
    });

    it('flags the group deleted/inactive and cancels its ACTIVE enrollments in one transaction', async () => {
      prisma.enrollment.updateMany.mockResolvedValue({ count: 2 });

      const result = await service.softDelete('g1', admin('b1'));

      expect(prisma.enrollment.updateMany).toHaveBeenCalledWith({
        where: { groupId: 'g1', status: 'ACTIVE', isDeleted: false },
        data: { status: 'CANCELLED' },
      });
      expect(prisma.group.update).toHaveBeenCalledWith({
        where: { id: 'g1' },
        data: { isDeleted: true, isActive: false },
      });
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(result).toEqual(
        expect.objectContaining({ isDeleted: true, isActive: false }),
      );
    });

    it('never deletes enrollments or attendance', async () => {
      prisma.enrollment.updateMany.mockResolvedValue({ count: 2 });

      await service.softDelete('g1', admin('b1'));

      expect(prisma.enrollment.deleteMany).not.toHaveBeenCalled();
      expect(prisma.attendance.deleteMany).not.toHaveBeenCalled();
      expect(prisma.attendance.updateMany).not.toHaveBeenCalled();
    });

    it('deletes a group with no active enrollments exactly as before', async () => {
      prisma.enrollment.updateMany.mockResolvedValue({ count: 0 });

      const result = await service.softDelete('g1', admin('b1'));

      expect(prisma.group.update).toHaveBeenCalledWith({
        where: { id: 'g1' },
        data: { isDeleted: true, isActive: false },
      });
      expect(result.isDeleted).toBe(true);
    });

    it('404s on an already-deleted group, leaving enrollments untouched', async () => {
      prisma.group.findFirst.mockResolvedValue(null);

      await expect(service.softDelete('g1', admin('b1'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(prisma.enrollment.updateMany).not.toHaveBeenCalled();
      expect(prisma.group.update).not.toHaveBeenCalled();
    });
  });

  describe('teacher provisioning on create/update', () => {
    const teacher1 = {
      id: 't1',
      branchId: 'b1',
      isActive: true,
      firstName: 'A',
      lastName: 'B',
    };
    const teacher2 = {
      id: 't2',
      branchId: 'b1',
      isActive: true,
      firstName: 'C',
      lastName: 'D',
    };

    beforeEach(() => {
      prisma.branch.findFirst.mockResolvedValue({
        id: 'b1',
        isActive: true,
        isDeleted: false,
      });
      prisma.courseTerm.findFirst.mockResolvedValue({
        id: 't1',
        isDeleted: false,
        course: { isDeleted: false, isActive: true },
      });
      prisma.group.create.mockResolvedValue({
        id: 'g1',
        branchId: 'b1',
        name: 'Group A',
        capacity: 20,
      });
    });

    it('creates a TeachingAssignment for every subject each listed teacher is registered to teach', async () => {
      prisma.teacher.findMany.mockResolvedValue([teacher1, teacher2]);
      prisma.teacherSubject.findMany.mockResolvedValue([
        { teacherId: 't1', subjectId: 's1' },
        { teacherId: 't1', subjectId: 's2' },
        { teacherId: 't2', subjectId: 's1' },
      ]);
      prisma.teachingAssignment.findMany.mockResolvedValue([]);

      await service.create(
        {
          courseTermId: 't1',
          name: 'Group A',
          capacity: 20,
          teacherIds: ['t1', 't2'],
        } as any,
        admin('b1'),
      );

      // skipDuplicates added in Phase 3 so a concurrent identical save is a no-op
      // rather than a P2002 on the unique triple (P2-001).
      expect(prisma.teachingAssignment.createMany).toHaveBeenCalledWith({
        skipDuplicates: true,
        data: [
          { teacherId: 't1', subjectId: 's1', groupId: 'g1' },
          { teacherId: 't1', subjectId: 's2', groupId: 'g1' },
          { teacherId: 't2', subjectId: 's1', groupId: 'g1' },
        ],
      });
    });

    it('rejects a teacherId that does not exist', async () => {
      prisma.teacher.findMany.mockResolvedValue([]);

      await expect(
        service.create(
          {
            courseTermId: 't1',
            name: 'Group A',
            capacity: 20,
            teacherIds: ['missing'],
          } as any,
          admin('b1'),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it("rejects a teacher whose branch does not match the group's branch", async () => {
      prisma.teacher.findMany.mockResolvedValue([{ ...teacher1, branchId: 'b2' }]);

      await expect(
        service.create(
          {
            courseTermId: 't1',
            name: 'Group A',
            capacity: 20,
            teacherIds: ['t1'],
          } as any,
          admin('b1'),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('on update, soft-deletes assignments for teachers removed from the roster', async () => {
      prisma.group.findFirst.mockResolvedValue({
        id: 'g1',
        branchId: 'b1',
        isDeleted: false,
      });
      prisma.group.update.mockResolvedValue({
        id: 'g1',
        branchId: 'b1',
        name: 'Group A',
      });
      prisma.teacher.findMany.mockResolvedValue([teacher1]);
      prisma.teacherSubject.findMany.mockResolvedValue([
        { teacherId: 't1', subjectId: 's1' },
      ]);
      prisma.teachingAssignment.findMany.mockResolvedValue([
        { id: 'ta1', teacherId: 't1', subjectId: 's1', groupId: 'g1' },
        { id: 'ta2', teacherId: 't2', subjectId: 's1', groupId: 'g1' },
      ]);

      await service.update('g1', { teacherIds: ['t1'] } as any, admin('b1'));

      expect(prisma.teachingAssignment.updateMany).toHaveBeenCalledWith({
        where: { id: { in: ['ta2'] } },
        data: { isDeleted: true },
      });
      expect(prisma.teachingAssignment.createMany).not.toHaveBeenCalled();
    });
  });
});
