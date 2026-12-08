import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';
import { StudentSelfService } from './student-self.service';
import { PrismaService } from '../prisma/prisma.service';

const student: AuthUser = {
  userId: 'user-a',
  email: 'a@example.com',
  branchId: 'branch-a',
  role: UserRole.STUDENT,
};
const profile = {
  id: 'student-a',
  branchId: 'branch-a',
  firstName: 'Alex',
  lastName: 'Smith',
  studentCode: 'STU_WAW_0001',
  branch: { name: 'Warsaw' },
  guardians: [],
};
const course = {
  id: 'course-a',
  name: 'Python',
  subjects: [{ subject: { id: 'subject-a', name: 'Programming' } }],
};
const teacher = { id: 'teacher-a', firstName: 'Anna', lastName: 'Nowak' };
const group = {
  id: 'group-a',
  name: 'Group A',
  courseTerm: { id: 'term-a', name: 'Winter', course },
  teachingAssignments: [
    { subject: { id: 'subject-a', name: 'Programming' }, teacher },
  ],
};

describe('Student self-service', () => {
  let db: any, service: StudentSelfService;
  beforeEach(() => {
    db = {
      student: { findFirst: jest.fn().mockResolvedValue(profile) },
      group: { findMany: jest.fn().mockResolvedValue([group]) },
      schedule: { findMany: jest.fn().mockResolvedValue([]) },
      courseSession: { findMany: jest.fn().mockResolvedValue([]) },
      attendance: {
        findMany: jest.fn().mockResolvedValue([]),
        groupBy: jest.fn().mockResolvedValue([]),
      },
    };
    service = new StudentSelfService(db as PrismaService);
  });
  it('resolves the profile from the signed-in user and branch, never a supplied student id', async () => {
    await expect(service.profile(student)).resolves.toEqual(profile);
    expect(db.student.findFirst.mock.calls[0][0].where).toMatchObject({
      userId: 'user-a',
      branchId: 'branch-a',
      isDeleted: false,
      branch: { isActive: true, isDeleted: false },
      user: { role: 'STUDENT', isActive: true, isDeleted: false },
    });
    const select = db.student.findFirst.mock.calls[0][0].select;
    for (const field of [
      'medicalCondition',
      'note',
      'hasKit',
      'testAnglais',
      'carte',
      'frenchFirstName',
      'frenchLastName',
    ])
      expect(select[field]).toBeUndefined();
    expect(select.user).toEqual({ select: { email: true } });
  });
  it.each([
    UserRole.ADMIN,
    UserRole.SUPER_ADMIN,
    UserRole.TEACHER,
    UserRole.PEDAGOGIES,
    UserRole.CODING_MANAGER,
    UserRole.ROBOTICS_MANAGER,
    UserRole.LANGUAGES_MANAGER,
  ])('rejects staff or teacher %s', async (role) => {
    await expect(
      service.dashboard({ ...student, role }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.student.findFirst).not.toHaveBeenCalled();
  });
  it('rejects missing branch and temporary credentials', async () => {
    await expect(
      service.profile({ ...student, branchId: null }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.profile({ ...student, mustChangePassword: true }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
  it('rejects unavailable profiles before performing academic queries', async () => {
    db.student.findFirst.mockResolvedValue(null);
    await expect(service.dashboard(student)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(db.group.findMany).not.toHaveBeenCalled();
  });
  it('scopes groups, timetable and actual sessions to active enrollments and own branch', async () => {
    await service.dashboard(student);
    const where = db.group.findMany.mock.calls[0][0].where;
    expect(where).toMatchObject({
      branchId: 'branch-a',
      isDeleted: false,
      isActive: true,
      enrollments: {
        some: { studentId: 'student-a', status: 'ACTIVE', isDeleted: false },
      },
    });
    for (const q of [db.schedule.findMany, db.courseSession.findMany])
      expect(q.mock.calls[0][0].where).toMatchObject({
        group: { ...where, id: { in: ['group-a'] } },
        teachingAssignment: {
          isDeleted: false,
          teacher: { branchId: 'branch-a' },
        },
        room: { branchId: 'branch-a' },
      });
    expect(db.courseSession.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        status: 'SCHEDULED',
        date: { gte: expect.any(Date), lte: expect.any(Date) },
      },
      take: 100,
    });
  });
  it('exposes only the teacher name and actual assignments and deduplicates courses and teachers', async () => {
    db.group.findMany.mockResolvedValue([
      group,
      { ...group, id: 'group-b', name: 'Group B' },
    ]);
    const result = await service.dashboard(student);
    expect(result.courses).toHaveLength(1);
    expect(result.teachers).toEqual([
      {
        ...teacher,
        assignments: [
          { subject: 'Programming', group: 'Group A', course: 'Python' },
          { subject: 'Programming', group: 'Group B', course: 'Python' },
        ],
      },
    ]);
    expect(
      db.group.findMany.mock.calls[0][0].select.teachingAssignments.select
        .teacher.select,
    ).toEqual({ id: true, firstName: true, lastName: true });
  });
  it('returns an empty dashboard for a newly approved student without groups', async () => {
    db.group.findMany.mockResolvedValue([]);
    const result = await service.dashboard(student);
    expect(result.groups).toEqual([]);
    expect(result.courses).toEqual([]);
    expect(result.teachers).toEqual([]);
    expect(result.attendance.summary.rate).toBeNull();
  });
  it('calculates recorded attendance, including late as attended and excluding excused and cancelled', async () => {
    db.attendance.groupBy.mockResolvedValue([
      { status: 'PRESENT', _count: { _all: 6 } },
      { status: 'LATE', _count: { _all: 2 } },
      { status: 'ABSENT', _count: { _all: 2 } },
      { status: 'EXCUSED', _count: { _all: 3 } },
      { status: 'CANCELLED', _count: { _all: 4 } },
    ]);
    const result = await service.attendance(student);
    expect(result.summary).toEqual({
      present: 6,
      late: 2,
      absent: 2,
      excused: 3,
      rate: 80,
    });
    expect(db.attendance.findMany.mock.calls[0][0]).toMatchObject({
      where: {
        studentId: 'student-a',
        isDeleted: false,
        enrollment: { studentId: 'student-a' },
        courseSession: { group: { branchId: 'branch-a' } },
      },
      take: 100,
    });
    expect(db.attendance.findMany.mock.calls[0][0].select.note).toBeUndefined();
    expect(
      db.attendance.groupBy.mock.calls[0][0].where.courseSession.status,
    ).toBe('SCHEDULED');
  });
  it('uses the existing student code for the digital card', async () => {
    await expect(service.card(student)).resolves.toEqual({
      studentCode: 'STU_WAW_0001',
      firstName: 'Alex',
      lastName: 'Smith',
      branch: 'Warsaw',
    });
  });
});
