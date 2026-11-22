import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { TeachingAssignmentsService } from './teaching-assignments.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string | null): AuthUser => ({
  userId: 'u1',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});
const superAdmin: AuthUser = {
  userId: 'u2',
  email: 'sa@x.com',
  role: UserRole.SUPER_ADMIN,
  branchId: null,
};

describe('TeachingAssignmentsService', () => {
  let service: TeachingAssignmentsService;
  let prisma: any;

  const group = { id: 'g1', branchId: 'b1', isActive: true, isDeleted: false };
  const teacher = {
    id: 't1',
    branchId: 'b1',
    isActive: true,
    isDeleted: false,
  };
  const subject = { id: 's1', isActive: true, isDeleted: false };

  beforeEach(async () => {
    prisma = {
      group: { findFirst: jest.fn() },
      teacher: { findFirst: jest.fn() },
      subject: { findFirst: jest.fn() },
      teacherSubject: { findUnique: jest.fn().mockResolvedValue({ teacherId: 't1', subjectId: 's1' }) },
      teachingAssignment: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      // create/resolveForSession now wrap their find-or-create in a Serializable
      // transaction so a concurrent duplicate retries into the winner's row instead
      // of surfacing a raw P2002 (P2-002). The same mock stands in for the client.
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeachingAssignmentsService,
        { provide: PrismaService, useValue: prisma },
      ],
    }).compile();

    service = module.get<TeachingAssignmentsService>(TeachingAssignmentsService);
  });

  describe('create', () => {
    const dto = { teacherId: 't1', subjectId: 's1', groupId: 'g1' };

    it('creates a valid assignment', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teachingAssignment.findFirst.mockResolvedValue(null);
      prisma.teachingAssignment.create.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.create(dto, admin('b1'));

      expect(prisma.teachingAssignment.create).toHaveBeenCalledWith({
        data: { teacherId: 't1', subjectId: 's1', groupId: 'g1' },
      });
      expect(result).toEqual(
        expect.objectContaining({ id: 'ta1', branchId: 'b1' }),
      );
    });

    it('rejects an unknown group (404)', async () => {
      prisma.group.findFirst.mockResolvedValue(null);

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rejects an inactive group (400)', async () => {
      prisma.group.findFirst.mockResolvedValue({ ...group, isActive: false });

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects an unknown teacher (404)', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(null);

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rejects an inactive teacher (400)', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue({
        ...teacher,
        isActive: false,
      });

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it("rejects a teacher whose branch does not match the group's branch (400)", async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue({
        ...teacher,
        branchId: 'b2',
      });

      await expect(service.create(dto, superAdmin)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects an unknown subject (404)', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(null);

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('rejects an inactive subject (400)', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue({
        ...subject,
        isActive: false,
      });

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rejects a teacher who is not registered to teach this subject (400)', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teacherSubject.findUnique.mockResolvedValue(null);

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        BadRequestException,
      );
      expect(prisma.teachingAssignment.create).not.toHaveBeenCalled();
    });

    it("rejects an ADMIN from a different branch than the group's (403)", async () => {
      prisma.group.findFirst.mockResolvedValue(group);

      await expect(service.create(dto, admin('b2'))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('rejects a duplicate active assignment (409)', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        isDeleted: false,
      });

      await expect(service.create(dto, admin('b1'))).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.teachingAssignment.create).not.toHaveBeenCalled();
    });

    it('reactivates a soft-deleted assignment for the same triple instead of creating a duplicate', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        isDeleted: true,
      });
      prisma.teachingAssignment.update.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.create(dto, admin('b1'));

      expect(prisma.teachingAssignment.update).toHaveBeenCalledWith({
        where: { id: 'ta1' },
        data: { isDeleted: false },
      });
      expect(prisma.teachingAssignment.create).not.toHaveBeenCalled();
      expect(result.isDeleted).toBe(false);
    });

    it('allows SUPER_ADMIN to create an assignment for any branch', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teachingAssignment.findFirst.mockResolvedValue(null);
      prisma.teachingAssignment.create.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await expect(service.create(dto, superAdmin)).resolves.toEqual(
        expect.objectContaining({ id: 'ta1' }),
      );
    });
  });

  describe('resolveForSession', () => {
    const dto = { teacherId: 't1', subjectId: 's1', groupId: 'g1' };

    it("rejects a teacher who has never been added to this group's roster", async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.teachingAssignment.findFirst.mockResolvedValue(null); // no membership row

      await expect(
        service.resolveForSession(dto, admin('b1')),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.subject.findFirst).not.toHaveBeenCalled();
    });

    it('rejects a group teacher who does not teach the requested subject', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.teachingAssignment.findFirst.mockResolvedValueOnce({
        id: 'ta-other',
        isDeleted: false,
      }); // membership check passes (some other subject)
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teacherSubject.findUnique.mockResolvedValue(null);

      await expect(
        service.resolveForSession(dto, admin('b1')),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('reuses the existing triple when the teacher already belongs to the group and teaches the subject', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teachingAssignment.findFirst
        .mockResolvedValueOnce({ id: 'ta1', isDeleted: false }) // membership check
        .mockResolvedValueOnce({
          id: 'ta1',
          teacherId: 't1',
          subjectId: 's1',
          groupId: 'g1',
          isDeleted: false,
          createdAt: new Date(),
          updatedAt: new Date(),
        }); // exact triple

      const result = await service.resolveForSession(dto, admin('b1'));

      expect(result.id).toBe('ta1');
      expect(prisma.teachingAssignment.create).not.toHaveBeenCalled();
    });

    it('self-heals by creating the exact triple when the teacher belongs to the group under a different subject', async () => {
      prisma.group.findFirst.mockResolvedValue(group);
      prisma.teacher.findFirst.mockResolvedValue(teacher);
      prisma.subject.findFirst.mockResolvedValue(subject);
      prisma.teachingAssignment.findFirst
        .mockResolvedValueOnce({ id: 'ta-other', isDeleted: false }) // membership check (different subject)
        .mockResolvedValueOnce(null); // exact triple missing
      prisma.teachingAssignment.create.mockResolvedValue({
        id: 'ta-new',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.resolveForSession(dto, admin('b1'));

      expect(prisma.teachingAssignment.create).toHaveBeenCalledWith({
        data: { teacherId: 't1', subjectId: 's1', groupId: 'g1' },
      });
      expect(result.id).toBe('ta-new');
    });
  });

  describe('findAll', () => {
    it("forces an ADMIN's query to their own branch", async () => {
      prisma.teachingAssignment.findMany.mockResolvedValue([]);
      prisma.teachingAssignment.count.mockResolvedValue(0);

      await service.findAll({ page: 1, limit: 20 } as any, admin('b1'));

      expect(prisma.teachingAssignment.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ group: { branchId: 'b1' } }),
        }),
      );
    });
  });

  describe('findById', () => {
    it('returns 404 for a missing/soft-deleted assignment', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue(null);

      await expect(
        service.findById('ta1', admin('b1')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rejects an ADMIN reading an assignment from another branch (403)', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        group: { branchId: 'b2' },
      });

      await expect(
        service.findById('ta1', admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });

  describe('update', () => {
    it('changes the teacher after re-validating branch/active state', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        group,
      });
      prisma.teacher.findFirst.mockResolvedValue({ ...teacher, id: 't2' });
      prisma.teachingAssignment.update.mockResolvedValue({
        id: 'ta1',
        teacherId: 't2',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.update(
        'ta1',
        { teacherId: 't2' },
        admin('b1'),
      );

      expect(result.teacherId).toBe('t2');
    });

    it('rejects changing the teacher to one not registered to teach the current subject (400)', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        group,
      });
      prisma.teacher.findFirst.mockResolvedValue({ ...teacher, id: 't2' });
      prisma.teacherSubject.findUnique.mockResolvedValue(null);

      await expect(
        service.update('ta1', { teacherId: 't2' }, admin('b1')),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.teachingAssignment.update).not.toHaveBeenCalled();
    });
  });

  describe('softDelete', () => {
    it('soft-deletes and returns the record', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: false,
        group,
      });
      prisma.teachingAssignment.update.mockResolvedValue({
        id: 'ta1',
        teacherId: 't1',
        subjectId: 's1',
        groupId: 'g1',
        isDeleted: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      const result = await service.softDelete('ta1', admin('b1'));

      expect(prisma.teachingAssignment.update).toHaveBeenCalledWith({
        where: { id: 'ta1' },
        data: { isDeleted: true },
      });
      expect(result.isDeleted).toBe(true);
    });

    it('rejects an ADMIN deleting an assignment from another branch (403)', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue({
        id: 'ta1',
        group: { branchId: 'b2' },
      });

      await expect(
        service.softDelete('ta1', admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });
  });
});
