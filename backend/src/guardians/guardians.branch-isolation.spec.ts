import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, NotFoundException } from '@nestjs/common';

import { GuardiansService } from './guardians.service';
import { PrismaService } from '../prisma/prisma.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * BUG-003 regression suite.
 *
 * findAll / findById / update / softDelete took no AuthUser at all, so any
 * branch ADMIN could list every guardian in the academy (names, phones,
 * emails — PII for other branches' children), then read, edit or soft-delete
 * any of them by id. The link/unlink endpoints were already branch-aware; this
 * extends the same ownership source — StudentGuardian -> Student.branchId — to
 * the four record endpoints, without touching the schema.
 */

const admin = (branchId: string): AuthUser => ({
  userId: 'u-admin',
  email: 'a@x.com',
  role: UserRole.ADMIN,
  branchId,
});

const adminWithoutBranch: AuthUser = {
  userId: 'u-orphan',
  email: 'orphan@x.com',
  role: UserRole.ADMIN,
  branchId: null,
};

const superAdmin: AuthUser = {
  userId: 'u-super',
  email: 'super@x.com',
  role: UserRole.SUPER_ADMIN,
  branchId: null,
};

const guardian = {
  id: 'g1',
  firstName: 'Karim',
  lastName: 'B',
  phone: '0550000011',
  email: 'karim@example.com',
  isDeleted: false,
};

describe('GuardiansService — branch isolation (BUG-003)', () => {
  let service: GuardiansService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      guardian: {
        create: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(guardian),
        update: jest.fn().mockResolvedValue(guardian),
      },
      student: { findFirst: jest.fn() },
      studentGuardian: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        findFirst: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [GuardiansService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<GuardiansService>(GuardiansService);
  });

  /** Whether the guardian is linked to a live student in the caller's branch. */
  const linkedToBranch = (linked: boolean) =>
    prisma.studentGuardian.findFirst.mockResolvedValue(
      linked ? { guardianId: guardian.id } : null,
    );

  // ------------------------------------------------------------------- read

  describe('findAll', () => {
    it('scopes an ADMIN to guardians of students in their own branch', async () => {
      await service.findAll({ page: 1, limit: 20 }, admin('b1'));

      const where = prisma.guardian.findMany.mock.calls[0][0].where;
      expect(where).toEqual({
        isDeleted: false,
        students: {
          some: {
            isDeleted: false,
            student: { isDeleted: false, branchId: 'b1' },
          },
        },
      });
      // The count must use the same filter, or the pagination meta lies.
      expect(prisma.guardian.count.mock.calls[0][0].where).toEqual(where);
    });

    it('applies no branch filter for SUPER_ADMIN', async () => {
      await service.findAll({ page: 1, limit: 20 }, superAdmin);

      expect(prisma.guardian.findMany.mock.calls[0][0].where).toEqual({
        isDeleted: false,
      });
    });

    it('refuses an ADMIN with no branch assigned rather than listing everything', async () => {
      await expect(
        service.findAll({ page: 1, limit: 20 }, adminWithoutBranch),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.guardian.findMany).not.toHaveBeenCalled();
    });
  });

  describe('findById', () => {
    it('allows an ADMIN to read a guardian of their own branch', async () => {
      linkedToBranch(true);

      await expect(service.findById('g1', admin('b1'))).resolves.toEqual(
        guardian,
      );
    });

    it('blocks cross-branch read', async () => {
      linkedToBranch(false);

      await expect(service.findById('g1', admin('b2'))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('resolves ownership through the linked student, in the caller branch', async () => {
      linkedToBranch(true);
      await service.findById('g1', admin('b1'));

      expect(prisma.studentGuardian.findFirst.mock.calls[0][0].where).toEqual({
        guardianId: 'g1',
        isDeleted: false,
        student: { isDeleted: false, branchId: 'b1' },
      });
    });

    it('allows SUPER_ADMIN without consulting links at all', async () => {
      await expect(service.findById('g1', superAdmin)).resolves.toEqual(
        guardian,
      );
      expect(prisma.studentGuardian.findFirst).not.toHaveBeenCalled();
    });

    it('404s an unknown guardian before any branch check leaks its existence', async () => {
      prisma.guardian.findFirst.mockResolvedValue(null);

      await expect(service.findById('nope', admin('b1'))).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });

    it('ignores a link whose student was soft-deleted', async () => {
      // findFirst is filtered on student.isDeleted:false, so a guardian whose
      // only branch tie is a deleted student is out of scope.
      linkedToBranch(false);

      await expect(service.findById('g1', admin('b1'))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(
        prisma.studentGuardian.findFirst.mock.calls[0][0].where.student
          .isDeleted,
      ).toBe(false);
    });

    it('ignores a soft-deleted link row', async () => {
      linkedToBranch(true);
      await service.findById('g1', admin('b1'));

      expect(
        prisma.studentGuardian.findFirst.mock.calls[0][0].where.isDeleted,
      ).toBe(false);
    });
  });

  // ------------------------------------------------------------------ write

  describe('update', () => {
    it('allows an ADMIN to update a guardian of their own branch', async () => {
      linkedToBranch(true);

      await service.update('g1', { firstName: 'Karim' }, admin('b1'));

      expect(prisma.guardian.update).toHaveBeenCalled();
    });

    it('blocks cross-branch update and writes nothing', async () => {
      linkedToBranch(false);

      await expect(
        service.update('g1', { phone: '0000000000' }, admin('b2')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.guardian.update).not.toHaveBeenCalled();
    });

    it('allows SUPER_ADMIN to update any guardian', async () => {
      await service.update('g1', { firstName: 'Karim' }, superAdmin);

      expect(prisma.guardian.update).toHaveBeenCalled();
    });
  });

  describe('softDelete', () => {
    it('allows an ADMIN to delete a guardian of their own branch', async () => {
      linkedToBranch(true);

      await service.softDelete('g1', admin('b1'));

      expect(prisma.guardian.update).toHaveBeenCalledWith({
        where: { id: 'g1' },
        data: { isDeleted: true },
      });
    });

    it('blocks cross-branch delete and writes nothing', async () => {
      linkedToBranch(false);

      await expect(
        service.softDelete('g1', admin('b2')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.guardian.update).not.toHaveBeenCalled();
    });

    it('allows SUPER_ADMIN to delete any guardian', async () => {
      await service.softDelete('g1', superAdmin);

      expect(prisma.guardian.update).toHaveBeenCalled();
    });
  });

  // ------------------------------------------------- link paths still usable

  describe('link/unlink keep working across the scoping change', () => {
    it('links a guardian that has no links yet — the create-then-link flow', async () => {
      // A guardian created a moment ago has no StudentGuardian rows, so it has
      // no branch yet. If link() used the scoped lookup, registering a new
      // student's parent would fail with 403 on the very next request.
      prisma.student.findFirst.mockResolvedValue({
        id: 's1',
        branchId: 'b1',
        isDeleted: false,
      });
      prisma.studentGuardian.findUnique.mockResolvedValue(null);
      prisma.studentGuardian.create.mockResolvedValue({});

      await expect(
        service.link('g1', 's1', { relationship: 'FATHER' } as any, admin('b1')),
      ).resolves.toEqual([]);

      expect(prisma.studentGuardian.create).toHaveBeenCalled();
    });

    it('still refuses to link a student from another branch', async () => {
      prisma.student.findFirst.mockResolvedValue({
        id: 's9',
        branchId: 'b2',
        isDeleted: false,
      });

      await expect(
        service.link('g1', 's9', { relationship: 'FATHER' } as any, admin('b1')),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.studentGuardian.create).not.toHaveBeenCalled();
    });

    it('unlinking the last link still returns, instead of 403ing the caller who just unlinked', async () => {
      prisma.student.findFirst.mockResolvedValue({
        id: 's1',
        branchId: 'b1',
        isDeleted: false,
      });
      prisma.studentGuardian.findUnique.mockResolvedValue({ isDeleted: false });
      prisma.studentGuardian.update.mockResolvedValue({});

      await expect(
        service.unlink('g1', 's1', admin('b1')),
      ).resolves.toEqual([]);
    });

    it('listStudents stays branch-filtered, so a cross-branch id yields nothing rather than PII', async () => {
      await service.listStudents('g1', admin('b1'));

      expect(prisma.studentGuardian.findMany.mock.calls[0][0].where).toEqual({
        guardianId: 'g1',
        isDeleted: false,
        student: { isDeleted: false, branchId: 'b1' },
      });
    });
  });
});
