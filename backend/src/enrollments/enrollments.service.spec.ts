import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { EnrollmentsService } from './enrollments.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const usableGroup = (overrides: Partial<any> = {}) => ({
  id: 'g1',
  branchId: 'b1',
  isActive: true,
  isDeleted: false,
  capacity: null,
  courseTermId: 'term1',
  courseTerm: {
    id: 'term1',
    courseId: 'course1',
    isDeleted: false,
    course: { isDeleted: false, isActive: true },
  },
  ...overrides,
});

describe('EnrollmentsService', () => {
  let service: EnrollmentsService;
  let prisma: any;
  let tx: any;

  beforeEach(async () => {
    tx = {
      enrollment: {
        count: jest.fn().mockResolvedValue(0),
        create: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
    };
    prisma = {
      student: { findFirst: jest.fn() },
      group: { findFirst: jest.fn() },
      enrollment: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
      },
      $transaction: jest.fn((cb) => cb(tx)),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        EnrollmentsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<EnrollmentsService>(EnrollmentsService);
  });

  it('404s when the student does not exist or is soft-deleted', async () => {
    prisma.student.findFirst.mockResolvedValue(null);

    await expect(
      service.enroll({ studentId: 's1', groupId: 'g1' }, admin('b1')),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects cross-branch enrollment (group branch != student branch)', async () => {
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b2',
      isDeleted: false,
    });
    prisma.group.findFirst.mockResolvedValue(usableGroup({ branchId: 'b1' }));

    await expect(
      service.enroll({ studentId: 's1', groupId: 'g1' }, admin('b1')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(tx.enrollment.create).not.toHaveBeenCalled();
  });

  it('rejects a second active enrollment in the same course (pre-check)', async () => {
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.group.findFirst.mockResolvedValue(usableGroup());
    prisma.enrollment.findFirst.mockResolvedValue({
      id: 'existing',
      status: 'ACTIVE',
    });

    await expect(
      service.enroll({ studentId: 's1', groupId: 'g1' }, admin('b1')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.enrollment.create).not.toHaveBeenCalled();
  });

  describe('stale enrollment whose group was soft-deleted', () => {
    beforeEach(() => {
      prisma.student.findFirst.mockResolvedValue({
        id: 's1',
        branchId: 'b1',
        isDeleted: false,
      });
      prisma.group.findFirst.mockResolvedValue(usableGroup({ id: 'g-new' }));
    });

    it('still rejects when the existing active enrollment sits in a LIVE group', async () => {
      prisma.enrollment.findFirst.mockResolvedValue({
        id: 'e-old',
        status: 'ACTIVE',
        isDeleted: false,
        group: { isDeleted: false },
      });

      await expect(
        service.enroll({ studentId: 's1', groupId: 'g-new' }, admin('b1')),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(tx.enrollment.updateMany).not.toHaveBeenCalled();
      expect(tx.enrollment.create).not.toHaveBeenCalled();
    });

    it('cancels (never deletes) the stale enrollment and then creates the new ACTIVE one', async () => {
      prisma.enrollment.findFirst.mockResolvedValue({
        id: 'e-old',
        status: 'ACTIVE',
        isDeleted: false,
        group: { isDeleted: true },
      });
      tx.enrollment.create.mockResolvedValue({
        id: 'e-new',
        studentId: 's1',
        groupId: 'g-new',
        status: 'ACTIVE',
      });

      const result = await service.enroll(
        { studentId: 's1', groupId: 'g-new' },
        admin('b1'),
      );

      // the old row is only flipped to CANCELLED — guarded so a concurrently
      // revived group falls back to the unique-index 409
      expect(tx.enrollment.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'e-old',
          status: 'ACTIVE',
          isDeleted: false,
          group: { isDeleted: true },
        },
        data: { status: 'CANCELLED' },
      });
      // ...and it happens before the new ACTIVE row is inserted
      expect(tx.enrollment.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
        tx.enrollment.create.mock.invocationCallOrder[0],
      );
      expect(result).toEqual(
        expect.objectContaining({ id: 'e-new', status: 'ACTIVE' }),
      );
    });

    it('does both inside the same transaction, so a failed insert rolls the cancellation back', async () => {
      prisma.enrollment.findFirst.mockResolvedValue({
        id: 'e-old',
        status: 'ACTIVE',
        isDeleted: false,
        group: { isDeleted: true },
      });
      tx.enrollment.create.mockResolvedValue({ id: 'e-new' });

      await service.enroll({ studentId: 's1', groupId: 'g-new' }, admin('b1'));

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      // no write happened outside the transaction callback
      expect(prisma.enrollment.update).not.toHaveBeenCalled();
    });
  });

  it('enrolls normally when the student has no enrollment in the course', async () => {
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.group.findFirst.mockResolvedValue(usableGroup());
    prisma.enrollment.findFirst.mockResolvedValue(null);
    tx.enrollment.create.mockResolvedValue({
      id: 'e1',
      studentId: 's1',
      courseId: 'course1',
      status: 'ACTIVE',
    });

    const result = await service.enroll(
      { studentId: 's1', groupId: 'g1' },
      admin('b1'),
    );

    expect(tx.enrollment.updateMany).not.toHaveBeenCalled();
    expect(tx.enrollment.create).toHaveBeenCalledWith({
      data: {
        studentId: 's1',
        courseId: 'course1',
        courseTermId: 'term1',
        groupId: 'g1',
        status: 'ACTIVE',
      },
    });
    expect(result).toEqual(expect.objectContaining({ status: 'ACTIVE' }));
  });

  it('allows enrolling the same student into a DIFFERENT course', async () => {
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.group.findFirst.mockResolvedValue(
      usableGroup({
        courseTerm: {
          id: 'term2',
          courseId: 'course2',
          isDeleted: false,
          course: { isDeleted: false, isActive: true },
        },
      }),
    );
    prisma.enrollment.findFirst.mockResolvedValue(null); // no existing ACTIVE enrollment in course2
    tx.enrollment.create.mockResolvedValue({
      id: 'e2',
      studentId: 's1',
      courseId: 'course2',
      status: 'ACTIVE',
    });

    const result = await service.enroll(
      { studentId: 's1', groupId: 'g1' },
      admin('b1'),
    );
    expect(result).toEqual(expect.objectContaining({ courseId: 'course2' }));
  });

  it('rejects enrollment when the group is at full capacity', async () => {
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b1',
      isDeleted: false,
    });
    prisma.group.findFirst.mockResolvedValue(usableGroup({ capacity: 2 }));
    prisma.enrollment.findFirst.mockResolvedValue(null);
    tx.enrollment.count.mockResolvedValue(2);

    await expect(
      service.enroll({ studentId: 's1', groupId: 'g1' }, admin('b1')),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(tx.enrollment.create).not.toHaveBeenCalled();
  });

  it('rejects an ADMIN enrolling into a group from another branch', async () => {
    prisma.student.findFirst.mockResolvedValue({
      id: 's1',
      branchId: 'b2',
      isDeleted: false,
    });
    prisma.group.findFirst.mockResolvedValue(usableGroup({ branchId: 'b2' }));

    await expect(
      service.enroll({ studentId: 's1', groupId: 'g1' }, admin('b1')),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects moving to a group in a different course term', async () => {
    prisma.enrollment.findFirst.mockResolvedValue({
      id: 'e1',
      status: 'ACTIVE',
      courseTermId: 'term1',
      groupId: 'g1',
      group: { branchId: 'b1' },
    });
    prisma.group.findFirst.mockResolvedValue(
      usableGroup({ id: 'g2', courseTermId: 'term-other' }),
    );

    await expect(
      service.moveGroup('e1', { groupId: 'g2' }, admin('b1')),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('cancel preserves the record and only flips status to CANCELLED', async () => {
    prisma.enrollment.findFirst.mockResolvedValue({
      id: 'e1',
      status: 'ACTIVE',
      group: { branchId: 'b1' },
    });
    prisma.enrollment.update.mockResolvedValue({
      id: 'e1',
      status: 'CANCELLED',
    });

    const result = await service.cancel('e1', admin('b1'));

    expect(prisma.enrollment.update).toHaveBeenCalledWith({
      where: { id: 'e1' },
      data: { status: 'CANCELLED' },
    });
    expect(result.status).toBe('CANCELLED');
  });
});
