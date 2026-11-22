import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';

import { StudentsService } from './students.service';
import { PrismaService } from '../prisma/prisma.service';
import { EducationLevel, UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

/**
 * BUG-005 regression suite — the students module had no spec at all, and it was
 * the one list endpoint in the codebase that took no query parameters and returned
 * every non-deleted student in a single response (for SUPER_ADMIN, every student in
 * every branch). That is what pushed the admin UI into mirroring whole tables in
 * the browser, which in turn produced BUG-004.
 */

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

describe('StudentsService.findAll', () => {
  let service: StudentsService;
  let prisma: any;

  beforeEach(async () => {
    prisma = {
      student: {
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      branch: { findFirst: jest.fn(), update: jest.fn() },
      $transaction: jest.fn((arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [StudentsService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<StudentsService>(StudentsService);
  });

  const argsOf = () => prisma.student.findMany.mock.calls[0][0];

  describe('pagination', () => {
    it('applies skip/take instead of returning the whole table', async () => {
      await service.findAll({ page: 3, limit: 25 }, admin('b1'));

      expect(argsOf().skip).toBe(50);
      expect(argsOf().take).toBe(25);
    });

    it('defaults to page 1 with a bounded page size', async () => {
      await service.findAll({}, admin('b1'));

      expect(argsOf().skip).toBe(0);
      expect(argsOf().take).toBe(20);
    });

    it('returns the { data, meta } envelope every other list endpoint uses', async () => {
      prisma.student.findMany.mockResolvedValue([{ id: 's1' }]);
      prisma.student.count.mockResolvedValue(41);

      const result = await service.findAll({ page: 2, limit: 20 }, admin('b1'));

      expect(result.data).toEqual([{ id: 's1' }]);
      expect(result.meta).toEqual({
        page: 2,
        limit: 20,
        total: 41,
        pageCount: 3,
      });
    });

    it('counts with the same filter it lists with, or the page count would lie', async () => {
      await service.findAll({ search: 'ahmed' }, admin('b1'));

      expect(prisma.student.count.mock.calls[0][0].where).toEqual(
        argsOf().where,
      );
    });
  });

  describe('branch scoping', () => {
    it('pins an ADMIN to their own branch', async () => {
      await service.findAll({}, admin('b1'));

      expect(argsOf().where.branchId).toBe('b1');
    });

    it('ignores a branchId an ADMIN tries to supply', async () => {
      await service.findAll({ branchId: 'b2' }, admin('b1'));

      expect(argsOf().where.branchId).toBe('b1');
    });

    it('lets SUPER_ADMIN filter by branch', async () => {
      await service.findAll({ branchId: 'b2' }, superAdmin);

      expect(argsOf().where.branchId).toBe('b2');
    });

    it('lets SUPER_ADMIN see every branch when no filter is given', async () => {
      await service.findAll({}, superAdmin);

      expect(argsOf().where).not.toHaveProperty('branchId');
    });

    it('refuses an ADMIN with no branch instead of listing everything', async () => {
      await expect(service.findAll({}, admin(null))).rejects.toBeInstanceOf(
        ForbiddenException,
      );
      expect(prisma.student.findMany).not.toHaveBeenCalled();
    });

    it('always excludes soft-deleted students', async () => {
      await service.findAll({}, admin('b1'));

      expect(argsOf().where.isDeleted).toBe(false);
    });
  });

  describe('search', () => {
    it('matches name, code and both phone numbers, case-insensitively', async () => {
      await service.findAll({ search: 'Ahmed' }, admin('b1'));

      const fields = argsOf().where.OR.map((c: any) => Object.keys(c)[0]);
      expect(fields).toEqual([
        'firstName',
        'lastName',
        'studentCode',
        'studentPhone',
        'guardianPhone',
      ]);
      for (const clause of argsOf().where.OR) {
        expect(Object.values(clause)[0]).toEqual({
          contains: 'Ahmed',
          mode: 'insensitive',
        });
      }
    });

    it('searches inside the branch scope, never across it', async () => {
      await service.findAll({ search: 'Ahmed' }, admin('b1'));

      expect(argsOf().where.branchId).toBe('b1');
    });

    it('trims the term and ignores a whitespace-only search', async () => {
      await service.findAll({ search: '   ' }, admin('b1'));

      expect(argsOf().where).not.toHaveProperty('OR');
    });

    it('finds a student the caller never downloaded — the search runs in the database', async () => {
      // The group picker relies on this: student #101 is reachable by search even
      // though no page of the cached list ever contained them (BUG-004).
      prisma.student.findMany.mockResolvedValue([
        { id: 's101', firstName: 'Student', lastName: '101' },
      ]);
      prisma.student.count.mockResolvedValue(1);

      const result = await service.findAll(
        { search: '101', limit: 50 },
        admin('b1'),
      );

      expect(result.data).toHaveLength(1);
      expect(argsOf().take).toBe(50);
    });
  });

  describe('education level filter', () => {
    it('narrows the query in the database, not just the current page', async () => {
      await service.findAll(
        { educationLevel: EducationLevel.MIDDLE_2 },
        admin('b1'),
      );

      expect(argsOf().where.educationLevel).toBe(EducationLevel.MIDDLE_2);
    });

    it('is omitted entirely when no level is requested', async () => {
      await service.findAll({}, admin('b1'));

      expect(argsOf().where).not.toHaveProperty('educationLevel');
    });

    it('stays inside the branch scope and keeps excluding soft-deleted rows', async () => {
      await service.findAll(
        { educationLevel: EducationLevel.PRIMARY_1, branchId: 'b2' },
        admin('b1'),
      );

      expect(argsOf().where.branchId).toBe('b1');
      expect(argsOf().where.isDeleted).toBe(false);
    });

    it('counts with the level applied so the pager total matches the rows', async () => {
      await service.findAll(
        { educationLevel: EducationLevel.SECONDARY_3 },
        admin('b1'),
      );

      expect(prisma.student.count.mock.calls[0][0].where).toEqual(
        argsOf().where,
      );
    });

    it('combines with search instead of replacing it', async () => {
      await service.findAll(
        { educationLevel: EducationLevel.UNIVERSITY, search: 'Ahmed' },
        admin('b1'),
      );

      expect(argsOf().where.educationLevel).toBe(EducationLevel.UNIVERSITY);
      expect(argsOf().where.OR).toHaveLength(5);
    });
  });

  /**
   * The 100-student bug: the UI treated one page as the whole database, so a
   * student past the first page looked deleted. These pin down the two facts the
   * front end now depends on — meta.total is the database total (not the page
   * size), and a later page really does reach later rows.
   */
  describe('pages beyond the first', () => {
    it('reports the database total, not the number of rows on the page', async () => {
      prisma.student.findMany.mockResolvedValue(
        Array.from({ length: 100 }, (_, i) => ({ id: `s${i}` })),
      );
      prisma.student.count.mockResolvedValue(519);

      const result = await service.findAll({ page: 1, limit: 100 }, superAdmin);

      expect(result.data).toHaveLength(100);
      expect(result.meta.total).toBe(519);
      expect(result.meta.pageCount).toBe(6);
    });

    it('reaches a student sitting past the first page', async () => {
      prisma.student.findMany.mockResolvedValue([{ id: 's350' }]);
      prisma.student.count.mockResolvedValue(519);

      const result = await service.findAll({ page: 4, limit: 100 }, superAdmin);

      expect(argsOf().skip).toBe(300);
      expect(argsOf().take).toBe(100);
      expect(result.data[0].id).toBe('s350');
    });

    it('orders deterministically, or paging would skip and repeat rows', async () => {
      await service.findAll({ page: 2, limit: 100 }, superAdmin);

      expect(argsOf().orderBy).toEqual([
        { lastName: 'asc' },
        { firstName: 'asc' },
      ]);
    });
  });
});
