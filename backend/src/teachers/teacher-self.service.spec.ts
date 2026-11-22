import { TeacherSelfService } from './teacher-self.service';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';

const user: AuthUser = {
  userId: 'user-a',
  email: 'login@x.com',
  role: UserRole.CODING_MANAGER,
  branchId: 'b1',
};

const assignment = (groupId: string, name: string) => ({
  subject: { id: 's1', name: 'JavaScript' },
  schedules: [],
  group: {
    id: groupId,
    name,
    isActive: true,
    courseTerm: { id: 'ct', name: 'Term', course: { id: 'c', name: 'Web' } },
    _count: { enrollments: 3 },
  },
});

describe('TeacherSelfService', () => {
  let service: TeacherSelfService;
  let prisma: any;
  let observations: any;

  beforeEach(() => {
    prisma = {
      teacher: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'teacher-a',
            branchId: 'b1',
            isActive: true,
          }),
        findUniqueOrThrow: jest.fn(),
      },
      teachingAssignment: {
        findMany: jest
          .fn()
          .mockResolvedValue([assignment('g1', 'B'), assignment('g2', 'A')]),
      },
      observation: {
        groupBy: jest
          .fn()
          .mockResolvedValue([
            { groupId: 'g1', _avg: { progress: 66.4 }, _count: { _all: 2 } },
          ]),
        findMany: jest
          .fn()
          .mockResolvedValue([{ groupId: 'g1', progress: 37 }]),
        aggregate: jest
          .fn()
          .mockResolvedValue({ _count: { _all: 2 }, _avg: { progress: 66.4 } }),
      },
      courseSession: {
        count: jest.fn().mockResolvedValue(0),
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };
    observations = { findMine: jest.fn().mockResolvedValue({ data: [] }) };
    service = new TeacherSelfService(prisma, observations);
  });

  afterEach(() => {
    jest.useRealTimers();
    delete process.env.OBSERVATION_GROUP_PROGRESS_MODE;
    delete process.env.ACADEMY_WEEK_START_DAY;
  });

  it('profile: login email and role come from the account, and no password field is selected or returned', async () => {
    prisma.teacher.findUniqueOrThrow.mockResolvedValue({
      id: 'teacher-a',
      firstName: 'Sara',
      lastName: 'Benali',
      phone: null,
      email: 'contact@x.com',
      score: 92,
      isActive: true,
      branch: { id: 'b1', name: 'Chlef' },
      rank: null,
      subjects: [{ subject: { id: 's1', name: 'JavaScript' } }],
    });

    const profile = await service.getProfile(user);

    expect(profile).toEqual(
      expect.objectContaining({
        email: 'login@x.com',
        role: UserRole.CODING_MANAGER,
        isManager: true,
        score: 92,
        scoreRange: { min: 0, max: 100 },
        specialization: 'JavaScript',
      }),
    );
    expect(
      prisma.teacher.findUniqueOrThrow.mock.calls[0][0].include.user,
    ).toBeUndefined();
    expect(JSON.stringify(profile)).not.toMatch(/password/i);
  });

  it("groups: only the caller's own live assignments are read", async () => {
    await service.getGroups(user);

    expect(prisma.teachingAssignment.findMany.mock.calls[0][0].where).toEqual({
      teacherId: 'teacher-a',
      isDeleted: false,
      group: { isDeleted: false },
    });
  });

  it('group progress is the rounded average by default, null without observations', async () => {
    const groups = await service.getGroups(user);

    expect(groups.map((g) => [g.name, g.progress, g.observationCount])).toEqual(
      [
        ['A', null, 0],
        ['B', 66, 2],
      ],
    );
    expect(prisma.observation.findMany).not.toHaveBeenCalled();
  });

  it('group progress is the most recent observation under the "latest" rule', async () => {
    process.env.OBSERVATION_GROUP_PROGRESS_MODE = 'latest';

    const groups = await service.getGroups(user);

    expect(groups.find((g) => g.id === 'g1')!.progress).toBe(37);
    expect(prisma.observation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        distinct: ['groupId'],
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      }),
    );
  });

  describe('dashboard week', () => {
    // Monday 5 October 2026, midday in Algiers.
    beforeEach(() => {
      jest.useFakeTimers().setSystemTime(new Date('2026-10-05T11:00:00Z'));
    });

    it('runs Saturday → Friday by default', async () => {
      const dashboard = await service.getDashboard(user);

      expect(dashboard).toEqual(
        expect.objectContaining({
          today: '2026-10-05',
          weekStartDay: 6,
          weekStart: '2026-10-03',
          weekEnd: '2026-10-09',
        }),
      );
      expect(prisma.courseSession.count.mock.calls[0][0].where.date).toEqual({
        gte: new Date('2026-10-03T00:00:00.000Z'),
        lte: new Date('2026-10-09T00:00:00.000Z'),
      });
    });

    it.each([
      ['0', '2026-10-04', '2026-10-10'], // Sunday
      ['1', '2026-10-05', '2026-10-11'], // Monday
    ])('follows ACADEMY_WEEK_START_DAY=%s', async (day, weekStart, weekEnd) => {
      process.env.ACADEMY_WEEK_START_DAY = day;

      const dashboard = await service.getDashboard(user);

      expect(dashboard.weekStart).toBe(weekStart);
      expect(dashboard.weekEnd).toBe(weekEnd);
    });
  });
});
