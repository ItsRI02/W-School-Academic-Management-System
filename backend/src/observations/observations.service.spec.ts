import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';

import { ObservationsService } from './observations.service';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const teacherUser: AuthUser = {
  userId: 'user-a',
  email: 'a@x.com',
  role: UserRole.TEACHER,
  branchId: 'b1',
};
const managerUser: AuthUser = { ...teacherUser, role: UserRole.CODING_MANAGER };
const superAdmin: AuthUser = {
  userId: 'user-sa',
  email: 'sa@x.com',
  role: UserRole.SUPER_ADMIN,
  branchId: null,
};

const teacherA = { id: 'teacher-a', branchId: 'b1', isActive: true };
const DATE = new Date('2026-09-28T00:00:00.000Z');

const row = (overrides: object = {}) => ({
  id: 'obs-1',
  teacherId: 'teacher-a',
  groupId: 'group-a',
  courseSessionId: null,
  date: DATE,
  goals: 'goals',
  content: 'content',
  problems: null,
  progress: 80,
  teacher: { id: 'teacher-a', firstName: 'A', lastName: 'T' },
  group: { id: 'group-a', name: 'Group A' },
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

const dto = (overrides: object = {}) => ({
  date: '2026-09-28',
  groupId: 'group-a',
  goals: 'goals',
  content: 'content',
  progress: 80,
  ...overrides,
});

describe('ObservationsService', () => {
  let service: ObservationsService;
  let prisma: any;

  beforeEach(() => {
    prisma = {
      teacher: {
        findFirst: jest.fn().mockResolvedValue(teacherA),
        count: jest.fn().mockResolvedValue(0),
      },
      teachingAssignment: {
        findFirst: jest.fn().mockResolvedValue({ id: 'ta-1' }),
      },
      courseSession: {
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
      },
      observation: {
        create: jest.fn().mockImplementation(({ data }) => row(data)),
        // Like Prisma, an undefined field leaves the stored value untouched.
        update: jest
          .fn()
          .mockImplementation(({ data }) =>
            row(
              Object.fromEntries(
                Object.entries(data).filter(([, v]) => v !== undefined),
              ),
            ),
          ),
        findFirst: jest.fn(),
        findMany: jest.fn().mockResolvedValue([]),
        count: jest.fn().mockResolvedValue(0),
        aggregate: jest.fn().mockResolvedValue({ _avg: { progress: null } }),
      },
      // Writes run in an interactive transaction; the same mock stands in for it.
      $transaction: jest.fn((fn: any) => fn(prisma)),
    };
    service = new ObservationsService(prisma);
  });

  describe('create', () => {
    it('takes the teacher from the authenticated account, never from the request', async () => {
      // Even if a teacherId reached the service (the DTO forbids it), it is ignored.
      await service.create(dto({ teacherId: 'teacher-b' }) as any, teacherUser);

      expect(prisma.teacher.findFirst).toHaveBeenCalledWith({
        where: { userId: 'user-a', isDeleted: false },
      });
      expect(prisma.observation.create.mock.calls[0][0].data.teacherId).toBe(
        'teacher-a',
      );
    });

    it("checks the group against the caller's own live teaching assignments", async () => {
      await service.create(dto(), teacherUser);

      expect(prisma.teachingAssignment.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            teacherId: 'teacher-a',
            groupId: 'group-a',
            isDeleted: false,
            group: { isDeleted: false },
          },
        }),
      );
    });

    it('refuses a group the caller does not teach, and writes nothing', async () => {
      prisma.teachingAssignment.findFirst.mockResolvedValue(null);

      await expect(service.create(dto(), teacherUser)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.observation.create).not.toHaveBeenCalled();
    });

    it('refuses an account with no linked teacher, and an inactive teacher', async () => {
      prisma.teacher.findFirst.mockResolvedValue(null);
      await expect(service.create(dto(), teacherUser)).rejects.toThrow(
        NotFoundException,
      );

      prisma.teacher.findFirst.mockResolvedValue({
        ...teacherA,
        isActive: false,
      });
      await expect(service.create(dto(), teacherUser)).rejects.toThrow(
        ForbiddenException,
      );
      expect(prisma.observation.create).not.toHaveBeenCalled();
    });

    it('stores the date as a date-only value and an empty problems as null', async () => {
      await service.create(dto({ problems: '' }), teacherUser);

      const { data } = prisma.observation.create.mock.calls[0][0];
      expect(data.date).toEqual(DATE);
      expect(data.problems).toBeNull();
    });

    describe('session link', () => {
      const session = (overrides: object = {}) => ({
        id: 'session-1',
        groupId: 'group-a',
        date: DATE,
        status: 'SCHEDULED',
        teachingAssignment: { teacherId: 'teacher-a' },
        ...overrides,
      });

      it('links automatically when exactly one scheduled session matches', async () => {
        prisma.courseSession.findMany.mockResolvedValue([{ id: 'session-1' }]);

        const result = await service.create(dto(), teacherUser);

        expect(prisma.courseSession.findMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: {
              groupId: 'group-a',
              date: DATE,
              status: 'SCHEDULED',
              isDeleted: false,
              teachingAssignment: { teacherId: 'teacher-a' },
            },
          }),
        );
        expect(result.courseSessionId).toBe('session-1');
      });

      it('leaves the link empty when there is no session, or more than one', async () => {
        expect(
          (await service.create(dto(), teacherUser)).courseSessionId,
        ).toBeNull();

        prisma.courseSession.findMany.mockResolvedValue([
          { id: 's1' },
          { id: 's2' },
        ]);
        expect(
          (await service.create(dto(), teacherUser)).courseSessionId,
        ).toBeNull();
      });

      it('accepts an explicit session that belongs to the caller, the group and the date', async () => {
        prisma.courseSession.findFirst.mockResolvedValue(session());

        const result = await service.create(
          dto({ courseSessionId: 'session-1' }),
          teacherUser,
        );
        expect(result.courseSessionId).toBe('session-1');
      });

      it.each([
        [
          "another teacher's session",
          { teachingAssignment: { teacherId: 'teacher-b' } },
          ForbiddenException,
        ],
        ["another group's session", { groupId: 'group-b' }, ForbiddenException],
        ['a cancelled session', { status: 'CANCELLED' }, BadRequestException],
        [
          'a session on another date',
          { date: new Date('2026-09-29T00:00:00.000Z') },
          BadRequestException,
        ],
      ])('refuses %s', async (_label, overrides, expected) => {
        prisma.courseSession.findFirst.mockResolvedValue(session(overrides));

        await expect(
          service.create(dto({ courseSessionId: 'session-1' }), teacherUser),
        ).rejects.toThrow(expected);
        expect(prisma.observation.create).not.toHaveBeenCalled();
      });

      it('refuses an unknown session', async () => {
        prisma.courseSession.findFirst.mockResolvedValue(null);

        await expect(
          service.create(dto({ courseSessionId: 'nope' }), teacherUser),
        ).rejects.toThrow(NotFoundException);
      });

      describe('one observation per session (OBSERVATION_ONE_PER_SESSION)', () => {
        afterEach(() => delete process.env.OBSERVATION_ONE_PER_SESSION);

        beforeEach(() => {
          prisma.courseSession.findMany.mockResolvedValue([
            { id: 'session-1' },
          ]);
          // The teacher already reported on session-1.
          prisma.observation.findFirst.mockResolvedValue({ id: 'obs-1' });
        });

        it('refuses a second observation for the same session by default', async () => {
          await expect(service.create(dto(), teacherUser)).rejects.toThrow(
            ConflictException,
          );
          expect(prisma.observation.findFirst).toHaveBeenCalledWith({
            where: { teacherId: 'teacher-a', courseSessionId: 'session-1' },
            select: { id: true },
          });
          expect(prisma.observation.create).not.toHaveBeenCalled();
        });

        it('checks and writes in one Serializable transaction', async () => {
          prisma.observation.findFirst.mockResolvedValue(null);

          await service.create(dto(), teacherUser);

          expect(prisma.$transaction).toHaveBeenCalledWith(
            expect.any(Function),
            { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
          );
        });

        it('allows it when the rule is switched off', async () => {
          process.env.OBSERVATION_ONE_PER_SESSION = 'false';

          const result = await service.create(dto(), teacherUser);

          expect(result.courseSessionId).toBe('session-1');
          expect(prisma.observation.findFirst).not.toHaveBeenCalled();
        });

        it('never limits observations that have no session', async () => {
          prisma.courseSession.findMany.mockResolvedValue([]);

          await service.create(dto(), teacherUser);
          expect(prisma.observation.findFirst).not.toHaveBeenCalled();
          expect(prisma.observation.create).toHaveBeenCalled();
        });
      });
    });
  });

  describe('own observations', () => {
    it("lists only the caller's rows, with group / year / range filters", async () => {
      await service.findMine(
        { groupId: 'group-a', year: 2026, dateFrom: '2026-03-01' },
        teacherUser,
      );

      expect(prisma.observation.findMany.mock.calls[0][0].where).toEqual({
        teacherId: 'teacher-a',
        groupId: 'group-a',
        date: {
          gte: new Date('2026-03-01T00:00:00.000Z'),
          lte: new Date('2026-12-31T00:00:00.000Z'),
        },
      });
    });

    it("answers 404 for another teacher's observation — the lookup is scoped by teacher", async () => {
      prisma.observation.findFirst.mockResolvedValue(null);

      await expect(service.findOneMine('obs-b', teacherUser)).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.observation.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'obs-b', teacherId: 'teacher-a' },
        }),
      );
    });

    it("does not update another teacher's observation", async () => {
      prisma.observation.findFirst.mockResolvedValue(null);

      await expect(
        service.updateMine('obs-b', { progress: 0 }, teacherUser),
      ).rejects.toThrow(NotFoundException);
      expect(prisma.observation.update).not.toHaveBeenCalled();
    });

    it('updates only the fields sent and leaves the session link alone', async () => {
      prisma.observation.findFirst.mockResolvedValue(
        row({ courseSessionId: 'session-1' }),
      );

      await service.updateMine('obs-1', { progress: 95 }, teacherUser);

      expect(prisma.observation.update.mock.calls[0][0].data).toEqual({
        date: undefined,
        courseSessionId: undefined,
        goals: undefined,
        content: undefined,
        problems: undefined,
        progress: 95,
      });
      expect(prisma.courseSession.findMany).not.toHaveBeenCalled();
    });

    it('re-resolves the session when the date changes', async () => {
      prisma.observation.findFirst.mockResolvedValue(
        row({ courseSessionId: 'session-1' }),
      );

      await service.updateMine('obs-1', { date: '2026-10-01' }, teacherUser);

      const { data } = prisma.observation.update.mock.calls[0][0];
      expect(data.date).toEqual(new Date('2026-10-01T00:00:00.000Z'));
      expect(data.courseSessionId).toBeNull();
    });
  });

  describe('pedagogical monitoring', () => {
    it("scopes a manager to their own teacher record's branch, ignoring a requested branch", async () => {
      await service.findAll({ branchId: 'other-branch' }, managerUser);

      expect(prisma.observation.findMany.mock.calls[0][0].where).toEqual(
        expect.objectContaining({ teacher: { branchId: 'b1' } }),
      );
    });

    it('lets SUPER_ADMIN see every branch, or narrow to one', async () => {
      await service.findAll({}, superAdmin);
      expect(
        prisma.observation.findMany.mock.calls[0][0].where.teacher,
      ).toBeUndefined();
      expect(prisma.teacher.findFirst).not.toHaveBeenCalled();

      await service.findAll({ branchId: 'b2' }, superAdmin);
      expect(
        prisma.observation.findMany.mock.calls[1][0].where.teacher,
      ).toEqual({ branchId: 'b2' });
    });

    it('requires every search word to match a teacher name or the group name', async () => {
      await service.findAll({ search: '  sara  benali ' }, superAdmin);

      const { AND } = prisma.observation.findMany.mock.calls[0][0].where;
      expect(AND).toHaveLength(2);
      expect(AND[0].OR).toEqual([
        { teacher: { firstName: { contains: 'sara', mode: 'insensitive' } } },
        { teacher: { lastName: { contains: 'sara', mode: 'insensitive' } } },
        { group: { name: { contains: 'sara', mode: 'insensitive' } } },
      ]);
    });

    it('reports stats within the same scope, with a null average when empty', async () => {
      prisma.teacher.count.mockResolvedValue(4);
      prisma.observation.count.mockResolvedValue(7);

      const empty = await service.stats(managerUser);
      expect(empty).toEqual({
        activeTeacherCount: 4,
        observationsThisMonth: 7,
        averageProgress: null,
      });
      expect(prisma.teacher.count).toHaveBeenCalledWith({
        where: { isDeleted: false, isActive: true, branchId: 'b1' },
      });

      prisma.observation.aggregate.mockResolvedValue({
        _avg: { progress: 85.6 },
      });
      expect((await service.stats(managerUser)).averageProgress).toBe(86);
    });
  });
});
