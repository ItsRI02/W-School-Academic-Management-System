import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { TeachersService } from './teachers.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const admin = (branchId: string): AuthUser => ({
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

describe('TeachersService', () => {
  let service: TeachersService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      teacher: {
        create: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
      },
      branch: { findFirst: jest.fn() },
      course: { findFirst: jest.fn() },
      courseTeacher: {
        findMany: jest.fn(),
        create: jest.fn(),
        findUnique: jest.fn(),
        delete: jest.fn(),
      },
      subject: { findMany: jest.fn() },
      teacherSubject: {
        findMany: jest.fn().mockResolvedValue([]),
        deleteMany: jest.fn(),
        createMany: jest.fn(),
      },
      // create/update now run the teacher row and its subject sync in one interactive
      // transaction (BUG-008 / P2-007); the same mock object stands in for the
      // transaction client.
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TeachersService,
        { provide: PrismaService, useValue: prisma },
        // Only reached for a teacher that has a login account (Teachers V2).
        { provide: UsersService, useValue: {} },
      ],
    }).compile();

    service = module.get<TeachersService>(TeachersService);
  });

  describe('branch ownership', () => {
    it("creates a teacher in the ADMIN caller's own branch, ignoring a mismatched branchId in the body", async () => {
      prisma.branch.findFirst.mockResolvedValue({
        id: 'branch-1',
        isActive: true,
        isDeleted: false,
      });
      prisma.teacher.create.mockResolvedValue({
        id: 't1',
        branchId: 'branch-1',
      });

      await service.create(
        { firstName: 'A', lastName: 'B', branchId: 'branch-2' },
        admin('branch-1'),
      );

      expect(prisma.teacher.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ branchId: 'branch-1' }),
        }),
      );
    });

    it('requires SUPER_ADMIN to specify a branchId', async () => {
      await expect(
        service.create({ firstName: 'A', lastName: 'B' } as any, superAdmin),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects an ADMIN fetching a teacher from another branch', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-2',
        isDeleted: false,
      });

      await expect(
        service.findById('t1', admin('branch-1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('allows SUPER_ADMIN to fetch a teacher from any branch', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-2',
        isDeleted: false,
      });

      await expect(service.findById('t1', superAdmin)).resolves.toEqual(
        expect.objectContaining({ id: 't1' }),
      );
    });
  });

  it('findAll reports per teacher whether a login account is linked', async () => {
    prisma.teacher.findMany.mockResolvedValue([
      { id: 't1', branchId: 'branch-1', userId: 'u1', subjects: [] },
      { id: 't2', branchId: 'branch-1', userId: null, subjects: [] },
    ]);
    prisma.teacher.count.mockResolvedValue(2);

    const { data } = await service.findAll({ page: 1, limit: 20 }, superAdmin);

    expect(data.map((t) => [t.id, t.hasAccount])).toEqual([
      ['t1', true],
      ['t2', false],
    ]);
  });

  describe('soft delete', () => {
    it('excludes soft-deleted teachers from findAll', async () => {
      prisma.teacher.findMany.mockResolvedValue([]);
      prisma.teacher.count.mockResolvedValue(0);

      await service.findAll({ page: 1, limit: 20 }, admin('branch-1'));

      expect(prisma.teacher.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isDeleted: false,
            branchId: 'branch-1',
          }),
        }),
      );
    });

    it('404s when fetching a soft-deleted teacher (findFirst already filters isDeleted)', async () => {
      prisma.teacher.findFirst.mockResolvedValue(null);

      await expect(
        service.findById('t1', admin('branch-1')),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.teacher.findFirst).toHaveBeenCalledWith({
        where: { id: 't1', isDeleted: false },
      });
    });
  });

  describe('course roster', () => {
    it('rejects rostering an inactive teacher onto a course', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-1',
        isDeleted: false,
        isActive: false,
      });

      await expect(
        service.assignCourse('t1', 'c1', admin('branch-1')),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.courseTeacher.create).not.toHaveBeenCalled();
    });

    it('rejects rostering onto a soft-deleted/missing course', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-1',
        isDeleted: false,
        isActive: true,
      });
      prisma.course.findFirst.mockResolvedValue(null);

      await expect(
        service.assignCourse('t1', 'c1', admin('branch-1')),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('subjects', () => {
    it('persists subjectIds when creating a teacher', async () => {
      prisma.branch.findFirst.mockResolvedValue({
        id: 'branch-1',
        isActive: true,
        isDeleted: false,
      });
      prisma.teacher.create.mockResolvedValue({ id: 't1', branchId: 'branch-1' });
      prisma.subject.findMany.mockResolvedValue([
        { id: 's1', name: 'Math', isActive: true },
        { id: 's2', name: 'Physics', isActive: true },
      ]);
      prisma.teacherSubject.findMany.mockResolvedValue([]);

      await service.create(
        { firstName: 'A', lastName: 'B', subjectIds: ['s1', 's2'] },
        admin('branch-1'),
      );

      expect(prisma.subject.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: { in: ['s1', 's2'] }, isDeleted: false },
        }),
      );
      // syncSubjects now issues its writes inside one interactive transaction rather
      // than as an array of operations, so the assertion moves from "how many ops
      // were queued" to "what was actually written": nothing to remove here, and the
      // insert is idempotent under a concurrent identical save (P2-007).
      expect(prisma.$transaction).toHaveBeenCalled();
      expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
      expect(prisma.teacherSubject.createMany).toHaveBeenCalledWith({
        skipDuplicates: true,
        data: [
          { teacherId: 't1', subjectId: 's1' },
          { teacherId: 't1', subjectId: 's2' },
        ],
      });
    });

    it('diffs subjectIds on update — removes dropped, adds new, leaves unchanged ones alone', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-1',
        isDeleted: false,
      });
      prisma.teacher.update.mockResolvedValue({ id: 't1' });
      prisma.subject.findMany.mockResolvedValue([
        { id: 's2', name: 'Physics', isActive: true },
        { id: 's3', name: 'Arabic', isActive: true },
      ]);
      // teacher currently has s1 (to be removed) and s2 (kept)
      prisma.teacherSubject.findMany.mockResolvedValue([
        { subjectId: 's1' },
        { subjectId: 's2' },
      ]);

      await service.update(
        't1',
        { subjectIds: ['s2', 's3'] },
        admin('branch-1'),
      );

      expect(prisma.teacherSubject.deleteMany).toHaveBeenCalledWith({
        where: { teacherId: 't1', subjectId: { in: ['s1'] } },
      });
      expect(prisma.teacherSubject.createMany).toHaveBeenCalledWith({
        skipDuplicates: true,
        data: [{ teacherId: 't1', subjectId: 's3' }],
      });
    });

    it('rejects an unknown subjectId without writing anything', async () => {
      prisma.branch.findFirst.mockResolvedValue({
        id: 'branch-1',
        isActive: true,
        isDeleted: false,
      });
      prisma.teacher.create.mockResolvedValue({ id: 't1', branchId: 'branch-1' });
      prisma.subject.findMany.mockResolvedValue([]); // none of the requested ids exist

      await expect(
        service.create(
          { firstName: 'A', lastName: 'B', subjectIds: ['missing-id'] },
          admin('branch-1'),
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
      // Creation now runs inside a transaction, so the assertion is about what was
      // written rather than whether a transaction was opened: no subject rows, and
      // the teacher row rolls back with the rest of the transaction (BUG-008).
      expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
      expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
    });

    it('rejects an inactive subjectId', async () => {
      prisma.branch.findFirst.mockResolvedValue({
        id: 'branch-1',
        isActive: true,
        isDeleted: false,
      });
      prisma.teacher.create.mockResolvedValue({ id: 't1', branchId: 'branch-1' });
      prisma.subject.findMany.mockResolvedValue([
        { id: 's1', name: 'Math', isActive: false },
      ]);

      await expect(
        service.create(
          { firstName: 'A', lastName: 'B', subjectIds: ['s1'] },
          admin('branch-1'),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
      expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
    });

    it('leaves existing subject assignments untouched when subjectIds is omitted on update', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-1',
        isDeleted: false,
      });
      prisma.teacher.update.mockResolvedValue({ id: 't1' });

      await service.update('t1', { firstName: 'Renamed' }, admin('branch-1'));

      expect(prisma.subject.findMany).not.toHaveBeenCalled();
      expect(prisma.teacherSubject.findMany).not.toHaveBeenCalled();
      // update() always opens a transaction now (the teacher row and any subject sync
      // must commit together), so "untouched" is asserted on the writes themselves.
      expect(prisma.teacherSubject.createMany).not.toHaveBeenCalled();
      expect(prisma.teacherSubject.deleteMany).not.toHaveBeenCalled();
    });

    it('rejects an ADMIN listing subjects for a teacher in another branch', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-2',
        isDeleted: false,
      });

      await expect(
        service.listSubjects('t1', admin('branch-1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('lists a teacher subjects as {id, name}', async () => {
      prisma.teacher.findFirst.mockResolvedValue({
        id: 't1',
        branchId: 'branch-1',
        isDeleted: false,
      });
      prisma.teacherSubject.findMany.mockResolvedValue([
        { subject: { id: 's1', name: 'Math' } },
        { subject: { id: 's2', name: 'Physics' } },
      ]);

      await expect(
        service.listSubjects('t1', admin('branch-1')),
      ).resolves.toEqual([
        { id: 's1', name: 'Math' },
        { id: 's2', name: 'Physics' },
      ]);
    });
  });
});
