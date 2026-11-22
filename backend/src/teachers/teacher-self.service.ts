import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { MANAGER_ROLES } from '../auth/roles.constants';
import { academyNow } from '../common/academy-time.util';
import {
  academyWeekStartDay,
  groupProgressMode,
  teacherScoreRange,
} from '../common/business-rules.util';
import {
  formatDateOnly,
  loadCurrentTeacher,
} from '../common/current-teacher.util';
import { ObservationsService } from '../observations/observations.service';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Everything behind /teachers/me. Every method starts from the authenticated
 * account and resolves its own Teacher — none accepts a teacher id.
 */
@Injectable()
export class TeacherSelfService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly observations: ObservationsService,
  ) {}

  async getProfile(user: AuthUser) {
    const { id } = await loadCurrentTeacher(this.prisma, user);

    const teacher = await this.prisma.teacher.findUniqueOrThrow({
      where: { id },
      include: {
        branch: { select: { id: true, name: true } },
        rank: { select: { id: true, name: true } },
        subjects: {
          where: { subject: { isDeleted: false } },
          select: { subject: { select: { id: true, name: true } } },
          orderBy: { subject: { name: 'asc' } },
        },
      },
    });
    const subjects = teacher.subjects.map((link) => link.subject);

    return {
      id: teacher.id,
      firstName: teacher.firstName,
      lastName: teacher.lastName,
      phone: teacher.phone,
      // The login email of the account, not Teacher.email (a contact address).
      email: user.email,
      role: user.role,
      isManager: MANAGER_ROLES.includes(user.role),
      rank: teacher.rank,
      score: teacher.score,
      // The currently configured range, so the page never hard-codes "/ 100".
      scoreRange: teacherScoreRange(),
      branch: teacher.branch,
      subjects,
      // The schema has no specialization/department field; the subjects the
      // teacher is registered to teach are the closest real data.
      specialization: subjects.length
        ? subjects.map((subject) => subject.name).join(' · ')
        : null,
      isActive: teacher.isActive,
    };
  }

  /** Groups reached through the teacher's own live TeachingAssignments — the existing Group↔Teacher link. */
  private async loadGroups(teacherId: string) {
    const progressMode = groupProgressMode();

    const [assignments, progressRows, latestRows] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where: { teacherId, isDeleted: false, group: { isDeleted: false } },
        include: {
          subject: { select: { id: true, name: true } },
          schedules: {
            where: { isDeleted: false },
            include: { room: { select: { id: true, name: true } } },
          },
          group: {
            include: {
              courseTerm: {
                select: {
                  id: true,
                  name: true,
                  course: { select: { id: true, name: true } },
                },
              },
              // Same definition of "active student" as GET /groups.
              _count: {
                select: {
                  enrollments: {
                    where: {
                      status: 'ACTIVE',
                      isDeleted: false,
                      student: { isDeleted: false },
                    },
                  },
                },
              },
            },
          },
        },
      }),
      this.prisma.observation.groupBy({
        by: ['groupId'],
        where: { teacherId },
        _avg: { progress: true },
        _count: { _all: true },
      }),
      // Only needed for the "latest" rule: each group's most recent observation.
      progressMode === 'latest'
        ? this.prisma.observation.findMany({
            where: { teacherId },
            distinct: ['groupId'],
            orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
            select: { groupId: true, progress: true },
          })
        : Promise.resolve([]),
    ]);

    const progressByGroup = new Map(progressRows.map((r) => [r.groupId, r]));
    const latestByGroup = new Map(
      latestRows.map((r) => [r.groupId, r.progress]),
    );
    // Not stored anywhere — derived on request under the configured rule
    // (OBSERVATION_GROUP_PROGRESS_MODE); null before the group's first observation.
    const progressOf = (groupId: string): number | null => {
      if (progressMode === 'latest') return latestByGroup.get(groupId) ?? null;
      const average = progressByGroup.get(groupId)?._avg.progress;
      return average == null ? null : Math.round(average);
    };

    type GroupView = {
      id: string;
      name: string;
      isActive: boolean;
      course: { id: string; name: string };
      courseTerm: { id: string; name: string };
      studentCount: number;
      subjects: { id: string; name: string }[];
      schedules: {
        id: string;
        dayOfWeek: number;
        startTime: string;
        endTime: string;
        room: { id: string; name: string };
      }[];
      observationCount: number;
      progress: number | null;
    };
    const groups = new Map<string, GroupView>();

    for (const assignment of assignments) {
      const { group } = assignment;
      let view = groups.get(group.id);
      if (!view) {
        const stats = progressByGroup.get(group.id);
        view = {
          id: group.id,
          name: group.name,
          isActive: group.isActive,
          course: group.courseTerm.course,
          courseTerm: { id: group.courseTerm.id, name: group.courseTerm.name },
          studentCount: group._count.enrollments,
          subjects: [],
          schedules: [],
          observationCount: stats?._count._all ?? 0,
          progress: progressOf(group.id),
        };
        groups.set(group.id, view);
      }
      view.subjects.push(assignment.subject);
      for (const slot of assignment.schedules) {
        view.schedules.push({
          id: slot.id,
          dayOfWeek: slot.dayOfWeek,
          startTime: slot.startTime,
          endTime: slot.endTime,
          room: slot.room,
        });
      }
    }

    const result = Array.from(groups.values());
    for (const view of result) {
      view.schedules.sort(
        (a, b) =>
          a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime),
      );
    }
    return result.sort((a, b) => a.name.localeCompare(b.name));
  }

  async getGroups(user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    return this.loadGroups(teacher.id);
  }

  /** The teacher's recurring weekly timetable, straight from the existing Schedule rows. */
  async getSchedule(user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);

    const slots = await this.prisma.schedule.findMany({
      where: {
        isDeleted: false,
        group: { isDeleted: false },
        teachingAssignment: { teacherId: teacher.id, isDeleted: false },
      },
      include: {
        group: { select: { id: true, name: true } },
        room: { select: { id: true, name: true } },
        teachingAssignment: {
          select: { subject: { select: { id: true, name: true } } },
        },
      },
      orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
    });

    return slots.map((slot) => ({
      id: slot.id,
      dayOfWeek: slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      group: slot.group,
      subject: slot.teachingAssignment.subject,
      room: slot.room,
    }));
  }

  async getDashboard(user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);

    const { date: today, time: nowTime } = academyNow();
    // First day of the week is a configurable rule (ACADEMY_WEEK_START_DAY,
    // default Saturday), so "this week" is Saturday → Friday unless changed.
    const weekStartDay = academyWeekStartDay();
    const daysIntoWeek = (today.getUTCDay() - weekStartDay + 7) % 7;
    const weekStart = new Date(today.getTime() - daysIntoWeek * DAY_MS);
    const weekEnd = new Date(weekStart.getTime() + 6 * DAY_MS);

    const mySessions = {
      isDeleted: false,
      status: 'SCHEDULED' as const,
      group: { isDeleted: false },
      teachingAssignment: { teacherId: teacher.id },
    };

    const [
      groups,
      sessionsThisWeek,
      sessionsToday,
      nextSession,
      observationStats,
      recent,
    ] = await Promise.all([
      this.loadGroups(teacher.id),
      this.prisma.courseSession.count({
        where: { ...mySessions, date: { gte: weekStart, lte: weekEnd } },
      }),
      this.prisma.courseSession.count({
        where: { ...mySessions, date: today },
      }),
      this.prisma.courseSession.findFirst({
        where: {
          ...mySessions,
          OR: [
            { date: { gt: today } },
            { date: today, endTime: { gt: nowTime } },
          ],
        },
        include: {
          room: { select: { id: true, name: true } },
          group: {
            select: {
              id: true,
              name: true,
              branch: { select: { id: true, name: true } },
              courseTerm: {
                select: { course: { select: { id: true, name: true } } },
              },
            },
          },
        },
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
      }),
      this.prisma.observation.aggregate({
        where: { teacherId: teacher.id },
        _count: { _all: true },
        _avg: { progress: true },
      }),
      this.observations.findMine({ page: 1, limit: 3 }, user),
    ]);

    return {
      today: formatDateOnly(today),
      weekStartDay,
      groupProgressMode: groupProgressMode(),
      weekStart: formatDateOnly(weekStart),
      weekEnd: formatDateOnly(weekEnd),
      groupCount: groups.length,
      activeGroupCount: groups.filter((group) => group.isActive).length,
      sessionsThisWeek,
      sessionsToday,
      observationCount: observationStats._count._all,
      averageProgress:
        observationStats._avg.progress === null
          ? null
          : Math.round(observationStats._avg.progress),
      nextSession: nextSession
        ? {
            id: nextSession.id,
            date: formatDateOnly(nextSession.date),
            isToday: nextSession.date.getTime() === today.getTime(),
            startTime: nextSession.startTime,
            endTime: nextSession.endTime,
            group: { id: nextSession.group.id, name: nextSession.group.name },
            course: nextSession.group.courseTerm.course,
            room: nextSession.room,
            branch: nextSession.group.branch,
          }
        : null,
      groupProgress: groups
        .filter((group) => group.progress !== null)
        .map((group) => ({
          groupId: group.id,
          name: group.name,
          progress: group.progress,
        })),
      recentObservations: recent.data,
    };
  }
}
