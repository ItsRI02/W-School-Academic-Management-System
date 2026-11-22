import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';

import { GroupsService } from './groups.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * P2-001 and BUG-008 regression suite.
 *
 * P2-001: removing a teacher from a group soft-deletes their TeachingAssignment
 * rows, but TeachingAssignment_teacherId_subjectId_groupId_key is a plain unique
 * index (Enrollment is the only partial index in the schema), so the soft-deleted
 * row still occupies the triple. syncTeachers only ever read live rows, so a
 * re-added teacher looked brand new and the insert died on P2002 -> 500. It now
 * reactivates instead, and skipDuplicates covers the concurrent case.
 *
 * BUG-008: the group row was written before the teacher sync ran and outside any
 * transaction, so a rejected teacher left an invisible group holding the unique
 * name — and the retry then failed with "a group with this name already exists".
 */

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const teacherA = {
  id: 't1',
  firstName: 'Hussein',
  lastName: 'A',
  branchId: 'b1',
  isActive: true,
  isDeleted: false,
};
const teacherB = {
  id: 't2',
  firstName: 'Amina',
  lastName: 'B',
  branchId: 'b1',
  isActive: true,
  isDeleted: false,
};

describe('GroupsService.syncTeachers — re-add and atomicity', () => {
  let service: GroupsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      group: {
        create: jest.fn().mockResolvedValue({ id: 'g1', branchId: 'b1' }),
        findFirst: jest.fn().mockResolvedValue({
          id: 'g1',
          branchId: 'b1',
          isDeleted: false,
        }),
        update: jest.fn().mockResolvedValue({ id: 'g1' }),
      },
      branch: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ id: 'b1', isActive: true, isDeleted: false }),
      },
      courseTerm: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'term1',
          isDeleted: false,
          course: { isDeleted: false, isActive: true },
        }),
      },
      enrollment: { findMany: jest.fn(), updateMany: jest.fn() },
      teacher: { findMany: jest.fn().mockResolvedValue([teacherA]) },
      teacherSubject: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ teacherId: 't1', subjectId: 's1' }]),
      },
      teachingAssignment: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 0 }),
        updateMany: jest.fn().mockResolvedValue({ count: 0 }),
      },
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [GroupsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<GroupsService>(GroupsService);
  });

  const createGroup = (teacherIds: string[]) =>
    service.create(
      {
        courseTermId: 'term1',
        name: 'Group A',
        capacity: 20,
        teacherIds,
      } as any,
      admin('b1'),
    );

  // ------------------------------------------------------------------ P2-001

  it('reactivates a soft-deleted assignment instead of inserting a duplicate', async () => {
    // Teacher A was in this group before and was removed: the row still exists,
    // soft-deleted, and still owns the unique triple.
    prisma.teachingAssignment.findMany.mockResolvedValue([
      {
        id: 'ta-old',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: true,
      },
    ]);

    await service.update('g1', { teacherIds: ['t1'] } as any, admin('b1'));

    expect(prisma.teachingAssignment.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ta-old'] } },
      data: { isDeleted: false },
    });
    // Nothing is inserted, so the unique index is never violated.
    expect(prisma.teachingAssignment.createMany).not.toHaveBeenCalled();
  });

  it('reads assignments without filtering isDeleted, so soft-deleted rows are visible', async () => {
    await service.update('g1', { teacherIds: ['t1'] } as any, admin('b1'));

    const where = prisma.teachingAssignment.findMany.mock.calls[0][0].where;
    expect(where).toEqual({ groupId: 'g1' });
    expect(where).not.toHaveProperty('isDeleted');
  });

  it('is idempotent: re-saving the same roster writes nothing new', async () => {
    prisma.teachingAssignment.findMany.mockResolvedValue([
      {
        id: 'ta-live',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
      },
    ]);

    await service.update('g1', { teacherIds: ['t1'] } as any, admin('b1'));

    expect(prisma.teachingAssignment.createMany).not.toHaveBeenCalled();
    expect(prisma.teachingAssignment.updateMany).not.toHaveBeenCalled();
  });

  it('inserts with skipDuplicates so a concurrent identical add is a no-op, not a P2002', async () => {
    await createGroup(['t1']);

    expect(prisma.teachingAssignment.createMany).toHaveBeenCalledWith(
      expect.objectContaining({ skipDuplicates: true }),
    );
  });

  it('removing one teacher leaves the other one alone', async () => {
    prisma.teacher.findMany.mockResolvedValue([teacherA]);
    prisma.teacherSubject.findMany.mockResolvedValue([
      { teacherId: 't1', subjectId: 's1' },
    ]);
    prisma.teachingAssignment.findMany.mockResolvedValue([
      {
        id: 'ta-a',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
      },
      {
        id: 'ta-b',
        teacherId: 't2',
        subjectId: 's2',
        groupId: 'g1',
        isDeleted: false,
      },
    ]);

    await service.update('g1', { teacherIds: ['t1'] } as any, admin('b1'));

    // Only t2's row is retired; t1's stays exactly as it was.
    expect(prisma.teachingAssignment.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ['ta-b'] } },
      data: { isDeleted: true },
    });
  });

  it('never re-retires an assignment that is already soft-deleted', async () => {
    prisma.teacher.findMany.mockResolvedValue([teacherA]);
    prisma.teachingAssignment.findMany.mockResolvedValue([
      {
        id: 'ta-live',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
      },
      {
        id: 'ta-already-gone',
        teacherId: 't2',
        subjectId: 's2',
        groupId: 'g1',
        isDeleted: true,
      },
    ]);

    await service.update('g1', { teacherIds: ['t1'] } as any, admin('b1'));

    expect(prisma.teachingAssignment.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: { isDeleted: true },
      }),
    );
  });

  // ------------------------------------------------------------------ BUG-008

  it('runs the group insert and the teacher sync in one transaction', async () => {
    await createGroup(['t1']);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(typeof prisma.$transaction.mock.calls[0][0]).toBe('function');
    expect(prisma.group.create).toHaveBeenCalled();
    expect(prisma.teachingAssignment.createMany).toHaveBeenCalled();
  });

  it('a rejected teacher aborts the whole creation rather than leaving a group behind', async () => {
    prisma.teacher.findMany.mockResolvedValue([
      { ...teacherB, isActive: false },
    ]);

    await expect(createGroup(['t2'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    // The insert was attempted inside the transaction the rejection unwinds, so
    // the group row is rolled back with it — no orphan holding the unique name.
    expect(prisma.teachingAssignment.createMany).not.toHaveBeenCalled();
  });

  it('a wrong-branch teacher aborts creation the same way', async () => {
    prisma.teacher.findMany.mockResolvedValue([
      { ...teacherB, branchId: 'b2' },
    ]);

    await expect(createGroup(['t2'])).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.teachingAssignment.createMany).not.toHaveBeenCalled();
  });

  it('update also keeps the group row and the roster in one transaction', async () => {
    await service.update(
      'g1',
      { name: 'Renamed', teacherIds: ['t1'] } as any,
      admin('b1'),
    );

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.group.update).toHaveBeenCalled();
  });
});
