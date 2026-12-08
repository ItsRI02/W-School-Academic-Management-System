import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { academyNow, academyTimezone } from '../common/academy-time.util';

// Explicit projections: never return staff contact details, other students,
// password hashes, internal notes, or legacy health fields to this portal.
const name = { id: true, name: true } as const;
const assignmentSelect = {
  subject: { select: name },
  teacher: { select: { id: true, firstName: true, lastName: true } },
} as const;
const liveAssignment = {
  isDeleted: false,
  teacher: { isDeleted: false, isActive: true },
  subject: { isDeleted: false, isActive: true },
} as const;
const liveCatalog = { isDeleted: false, isActive: true } as const;
const classSelect = {
  id: true,
  startTime: true,
  endTime: true,
  group: {
    select: { ...name, courseTerm: { select: { course: { select: name } } } },
  },
  room: { select: name },
  teachingAssignment: { select: assignmentSelect },
} as const;

@Injectable()
export class StudentSelfService {
  constructor(private readonly prisma: PrismaService) {}

  private async ownProfile(user: AuthUser) {
    if (
      user.role !== UserRole.STUDENT ||
      user.mustChangePassword ||
      !user.branchId
    )
      throw new ForbiddenException();
    const student = await this.prisma.student.findFirst({
      where: {
        userId: user.userId,
        branchId: user.branchId,
        isDeleted: false,
        branch: liveCatalog,
        user: { isActive: true, isDeleted: false, role: UserRole.STUDENT },
      },
      select: {
        id: true,
        studentCode: true,
        firstName: true,
        lastName: true,
        dateOfBirth: true,
        address: true,
        studentPhone: true,
        guardianPhone: true,
        educationLevel: true,
        discoverySource: true,
        createdAt: true,
        branchId: true,
        branch: { select: { ...name, address: true, phone: true } },
        user: { select: { email: true } },
        guardians: {
          where: { isDeleted: false, guardian: { isDeleted: false } },
          select: {
            relationship: true,
            isPrimary: true,
            guardian: {
              select: { firstName: true, lastName: true, phone: true },
            },
          },
        },
      },
    });
    if (!student)
      throw new NotFoundException(
        'Student profile not available. Contact W School administration.',
      );
    return student;
  }

  async profile(user: AuthUser) {
    return this.ownProfile(user);
  }

  private async academic(user: AuthUser) {
    const profile = await this.ownProfile(user);
    const { date, time } = academyNow();
    const end = new Date(date.getTime() + 30 * 86400000);
    const enrollment: Prisma.EnrollmentWhereInput = {
      studentId: profile.id,
      status: 'ACTIVE',
      isDeleted: false,
      course: liveCatalog,
      courseTerm: liveCatalog,
    };
    const group: Prisma.GroupWhereInput = {
      ...liveCatalog,
      branchId: profile.branchId,
      courseTerm: { ...liveCatalog, course: liveCatalog },
      enrollments: { some: enrollment },
    };
    const groupRows = await this.prisma.group.findMany({
      where: group,
      select: {
        ...name,
        courseTerm: {
          select: {
            ...name,
            startDate: true,
            endDate: true,
            course: {
              select: {
                ...name,
                description: true,
                subjects: {
                  where: { subject: liveCatalog },
                  select: { subject: { select: name } },
                },
              },
            },
          },
        },
        teachingAssignments: {
          where: {
            ...liveAssignment,
            teacher: { ...liveCatalog, branchId: profile.branchId },
          },
          select: assignmentSelect,
        },
      },
      orderBy: { name: 'asc' },
    });
    const groupIds = groupRows.map((g) => g.id);
    const scopedGroup = { ...group, id: { in: groupIds } };
    const assignment = {
      ...liveAssignment,
      teacher: { ...liveCatalog, branchId: profile.branchId },
    };
    const [slots, sessions] = await Promise.all([
      this.prisma.schedule.findMany({
        where: {
          isDeleted: false,
          group: scopedGroup,
          teachingAssignment: assignment,
          room: { ...liveCatalog, branchId: profile.branchId },
        },
        select: { ...classSelect, dayOfWeek: true },
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
      }),
      this.prisma.courseSession.findMany({
        where: {
          isDeleted: false,
          status: 'SCHEDULED',
          group: scopedGroup,
          teachingAssignment: assignment,
          room: { ...liveCatalog, branchId: profile.branchId },
          date: { gte: date, lte: end },
          OR: [{ date: { gt: date } }, { endTime: { gt: time } }],
        },
        select: { ...classSelect, date: true },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
        take: 100,
      }),
    ]);
    // The catalog can list subjects with no assigned teacher yet. Do not invent teachers.
    const teachers = new Map<
      string,
      {
        id: string;
        firstName: string;
        lastName: string;
        assignments: { subject: string; group: string; course: string }[];
      }
    >();
    for (const g of groupRows)
      for (const a of g.teachingAssignments) {
        const existing = teachers.get(a.teacher.id) ?? {
          ...a.teacher,
          assignments: [],
        };
        existing.assignments.push({
          subject: a.subject.name,
          group: g.name,
          course: g.courseTerm.course.name,
        });
        teachers.set(a.teacher.id, existing);
      }
    const courses = [
      ...new Map(
        groupRows.map((g) => [g.courseTerm.course.id, g.courseTerm.course]),
      ).values(),
    ];
    return {
      profile,
      groups: groupRows,
      courses,
      teachers: [...teachers.values()],
      schedule: {
        weekly: slots,
        upcoming: sessions,
        timezone: academyTimezone(),
        today: date.toISOString().slice(0, 10),
        horizonDays: 30,
        upcomingLimit: 100,
      },
    };
  }

  private async attendanceFor(studentId: string, branchId: string) {
    // Include historical records from past enrollments, but never notes or other students.
    const where: Prisma.AttendanceWhereInput = {
      studentId,
      isDeleted: false,
      enrollment: { studentId },
      courseSession: { isDeleted: false, group: { branchId } },
    };
    const [records, counts] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        select: {
          id: true,
          status: true,
          courseSession: {
            select: { ...classSelect, date: true, status: true },
          },
        },
        orderBy: [
          { courseSession: { date: 'desc' } },
          { courseSession: { startTime: 'desc' } },
          { id: 'desc' },
        ],
        take: 100,
      }),
      this.prisma.attendance.groupBy({
        by: ['status'],
        where: {
          ...where,
          courseSession: {
            ...(where.courseSession as Prisma.CourseSessionWhereInput),
            status: 'SCHEDULED',
          },
        },
        _count: { _all: true },
      }),
    ]);
    const count = (status: string) =>
      counts.find((c) => c.status === status)?._count._all ?? 0;
    const present = count('PRESENT'),
      late = count('LATE'),
      absent = count('ABSENT'),
      excused = count('EXCUSED');
    const denominator = present + late + absent;
    return {
      records,
      limit: 100,
      summary: {
        present,
        late,
        absent,
        excused,
        rate: denominator
          ? Math.round(((present + late) * 100) / denominator)
          : null,
      },
    };
  }

  async attendance(user: AuthUser) {
    const p = await this.ownProfile(user);
    return this.attendanceFor(p.id, p.branchId);
  }
  async dashboard(user: AuthUser) {
    const data = await this.academic(user);
    return {
      ...data,
      attendance: await this.attendanceFor(
        data.profile.id,
        data.profile.branchId,
      ),
    };
  }
  async courses(user: AuthUser) {
    return (await this.academic(user)).courses;
  }
  async groups(user: AuthUser) {
    return (await this.academic(user)).groups;
  }
  async teachers(user: AuthUser) {
    return (await this.academic(user)).teachers;
  }
  async schedule(user: AuthUser) {
    return (await this.academic(user)).schedule;
  }
  async card(user: AuthUser) {
    const p = await this.ownProfile(user);
    return {
      studentCode: p.studentCode,
      firstName: p.firstName,
      lastName: p.lastName,
      branch: p.branch.name,
    };
  }
}
