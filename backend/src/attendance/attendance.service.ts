import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { assertBranchAccess } from '../common/branch-scope.util';
import { academyNow, academyToday } from '../common/academy-time.util';
import { CheckInDto } from './dto/check-in.dto';
import { CancelAttendanceDto } from './dto/cancel-attendance.dto';
import { ListStudentAttendanceQueryDto } from './dto/list-attendance-query.dto';
import { MarkAttendanceDto } from './dto/mark-attendance.dto';
import { UpdateAttendanceNoteDto } from './dto/update-attendance-note.dto';
import { TodayGroupsQueryDto } from './dto/today-groups-query.dto';
import { GroupAttendanceHistoryQueryDto } from './dto/group-attendance-history-query.dto';

function todayDateOnly(): Date {
  return academyToday();
}

/**
 * Date and wall-clock time ("HH:mm") of the same instant, both resolved in the
 * academy's own time zone (see academy-time.util) so they never disagree about
 * which side of midnight "now" falls on — and so the "HH:mm" can be compared
 * directly against the local session times staff typed in. Reading this from
 * toISOString() instead compared a UTC clock against local strings, which made
 * a finished session look like it was still running.
 */
function currentDateAndTime(): { date: Date; time: string } {
  return academyNow();
}

@Injectable()
export class AttendanceService {
  constructor(private readonly prisma: PrismaService) {}

  async checkIn(dto: CheckInDto, user: AuthUser) {
    const student = await this.prisma.student.findFirst({
      where: { studentCode: dto.studentCode, isDeleted: false },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    assertBranchAccess(user, student.branchId);

    const activeEnrollments = await this.prisma.enrollment.findMany({
      where: { studentId: student.id, status: 'ACTIVE', isDeleted: false },
      select: { id: true, groupId: true },
    });

    const { date, time } = currentDateAndTime();

    if (activeEnrollments.length === 0) {
      return {
        student: this.toStudentDto(student),
        date,
        records: [],
        state: 'NO_SESSION_TODAY' as const,
        sessionsToday: [],
      };
    }

    const enrollmentByGroupId = new Map(
      activeEnrollments.map((e) => [e.groupId, e.id]),
    );
    const groupIds = activeEnrollments.map((e) => e.groupId);

    // Every SCHEDULED session today for these groups — not just the active
    // one — so a "nothing scheduled today" response can be told apart from
    // "scheduled today but not in progress right now" (before start / after
    // end). Only the active subset (filtered below) ever gets an attendance
    // record: a student enrolled in several groups must not have every one
    // of today's sessions marked PRESENT from a single scan.
    const todaysSessions = await this.prisma.courseSession.findMany({
      where: {
        groupId: { in: groupIds },
        date,
        status: 'SCHEDULED',
        isDeleted: false,
        group: {
          isDeleted: false,
          branchId: student.branchId,
          courseTerm: { course: { isDeleted: false } },
        },
      },
      include: { group: true },
      orderBy: { startTime: 'asc' },
    });

    if (todaysSessions.length === 0) {
      return {
        student: this.toStudentDto(student),
        date,
        records: [],
        state: 'NO_SESSION_TODAY' as const,
        sessionsToday: [],
      };
    }

    // Sessions that haven't ended yet — pre-session ("hasn't started") and
    // in-progress sessions are both eligible for check-in; only a session
    // whose endTime has passed is excluded. todaysSessions is ordered by
    // startTime asc, and filter preserves that order.
    const notEnded = todaysSessions.filter((s) => s.endTime > time);

    if (notEnded.length === 0) {
      // Every session today has ended, but the student may already have been
      // checked in (manually, or by an earlier scan) before it ended — that
      // existing record must still be recognized as ALREADY_PRESENT rather
      // than being reported as a denial that makes it look like nothing was
      // ever recorded.
      const endedSessionIds = todaysSessions.map((s) => s.id);
      const existingOnEnded = await this.prisma.attendance.findFirst({
        where: {
          studentId: student.id,
          courseSessionId: { in: endedSessionIds },
          isDeleted: false,
        },
        orderBy: { createdAt: 'desc' },
      });

      if (existingOnEnded) {
        const session = todaysSessions.find(
          (s) => s.id === existingOnEnded.courseSessionId,
        )!;
        return {
          student: this.toStudentDto(student),
          date,
          state: 'ALREADY_PRESENT' as const,
          sessionsToday: [],
          records: [
            {
              attendanceId: existingOnEnded.id,
              courseSessionId: session.id,
              groupId: session.groupId,
              status: existingOnEnded.status,
              startTime: session.startTime,
              endTime: session.endTime,
              wasCreated: false,
            },
          ],
        };
      }

      return {
        student: this.toStudentDto(student),
        date,
        records: [],
        state: 'SESSION_ENDED' as const,
        sessionsToday: todaysSessions.map((s) => ({
          groupId: s.groupId,
          groupName: s.group.name,
          courseSessionId: s.id,
          startTime: s.startTime,
          endTime: s.endTime,
          upcoming: false,
        })),
      };
    }

    // Exactly one target session per scan, even if the student has several
    // not-yet-ended sessions today across different groups: the currently
    // active one takes priority, otherwise the soonest upcoming one. This
    // keeps a single scan from marking every group PRESENT at once.
    const active = notEnded.filter((s) => s.startTime <= time);
    const target = active.length > 0 ? active[0] : notEnded[0];

    const existingBefore = await this.prisma.attendance.findFirst({
      where: {
        studentId: student.id,
        courseSessionId: target.id,
        isDeleted: false,
      },
    });

    if (!existingBefore) {
      // ON CONFLICT DO NOTHING on the unique constraint (studentId, courseSessionId) makes concurrent scans safe without manual locking.
      await this.prisma.attendance.createMany({
        data: [
          {
            studentId: student.id,
            enrollmentId: enrollmentByGroupId.get(target.groupId)!,
            courseSessionId: target.id,
            status: 'PRESENT' as const,
          },
        ],
        skipDuplicates: true,
      });
    }

    const finalRecord = await this.prisma.attendance.findFirst({
      where: {
        studentId: student.id,
        courseSessionId: target.id,
        isDeleted: false,
      },
    });

    const state: 'ALREADY_PRESENT' | 'PRESENT_RECORDED' = existingBefore
      ? 'ALREADY_PRESENT'
      : 'PRESENT_RECORDED';

    return {
      student: this.toStudentDto(student),
      date,
      state,
      sessionsToday: [],
      records: finalRecord
        ? [
            {
              attendanceId: finalRecord.id,
              courseSessionId: target.id,
              groupId: target.groupId,
              status: finalRecord.status,
              startTime: target.startTime,
              endTime: target.endTime,
              wasCreated: !existingBefore,
            },
          ]
        : [],
    };
  }

  private toStudentDto(student: {
    id: string;
    studentCode: string;
    firstName: string;
    lastName: string;
    branchId: string;
  }) {
    return {
      id: student.id,
      studentCode: student.studentCode,
      firstName: student.firstName,
      lastName: student.lastName,
      branchId: student.branchId,
    };
  }

  async listForStudent(
    studentId: string,
    query: ListStudentAttendanceQueryDto,
    user: AuthUser,
  ) {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, isDeleted: false },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    assertBranchAccess(user, student.branchId);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const sessionFilter: Prisma.CourseSessionWhereInput = {
      ...(query.date ? { date: new Date(query.date) } : {}),
      ...(query.dateFrom || query.dateTo
        ? {
            date: {
              ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
              ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
            },
          }
        : {}),
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(query.courseId
        ? { group: { courseTerm: { courseId: query.courseId } } }
        : {}),
    };

    const where: Prisma.AttendanceWhereInput = {
      studentId,
      isDeleted: false,
      ...(query.status ? { status: query.status } : {}),
      ...(Object.keys(sessionFilter).length > 0
        ? { courseSession: sessionFilter }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.attendance.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.attendance.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async listForSession(sessionId: string, user: AuthUser) {
    const session = await this.prisma.courseSession.findFirst({
      where: { id: sessionId, isDeleted: false },
      include: { group: true },
    });
    if (!session) {
      throw new NotFoundException('Course session not found');
    }
    assertBranchAccess(user, session.group.branchId);

    return this.prisma.attendance.findMany({
      where: { courseSessionId: sessionId, isDeleted: false },
      orderBy: { createdAt: 'asc' },
    });
  }

  async cancel(attendanceId: string, dto: CancelAttendanceDto, user: AuthUser) {
    const attendance = await this.prisma.attendance.findFirst({
      where: { id: attendanceId, isDeleted: false },
      include: { student: true },
    });
    if (!attendance) {
      throw new NotFoundException('Attendance record not found');
    }
    assertBranchAccess(user, attendance.student.branchId);

    return this.prisma.attendance.update({
      where: { id: attendanceId },
      data: {
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledById: user.userId,
        cancellationReason: dto.reason,
      },
    });
  }

  /**
   * Groups with a SCHEDULED session today, one row per (group, session) —
   * a group with two sessions today (uncommon, but not prevented by the
   * schema) appears twice, each tied to its own session. Drives the
   * Attendance page's "today's groups" landing list.
   */
  async getTodayGroups(query: TodayGroupsQueryDto, user: AuthUser) {
    const branchId =
      user.role === UserRole.ADMIN ? user.branchId : query.branchId;
    if (user.role === UserRole.ADMIN && !branchId) {
      return [];
    }

    const date = todayDateOnly();

    const sessions = await this.prisma.courseSession.findMany({
      where: {
        date,
        status: 'SCHEDULED',
        isDeleted: false,
        group: {
          isDeleted: false,
          ...(branchId ? { branchId } : {}),
          courseTerm: { course: { isDeleted: false } },
        },
      },
      include: {
        group: { include: { courseTerm: { include: { course: true } } } },
        room: true,
        teachingAssignment: { include: { teacher: true } },
      },
      orderBy: { startTime: 'asc' },
    });

    if (sessions.length === 0) return [];

    const groupIds = Array.from(new Set(sessions.map((s) => s.groupId)));
    const sessionIds = sessions.map((s) => s.id);

    const [studentCounts, presentCounts] = await Promise.all([
      this.prisma.enrollment.groupBy({
        by: ['groupId'],
        // Soft-deleted students keep their ACTIVE enrollment, so without this filter
        // they inflated every group's expected head count on the attendance page
        // (BUG-007). Their attendance history is untouched.
        where: {
          groupId: { in: groupIds },
          status: 'ACTIVE',
          isDeleted: false,
          student: { isDeleted: false },
        },
        _count: true,
      }),
      this.prisma.attendance.groupBy({
        by: ['courseSessionId'],
        where: {
          courseSessionId: { in: sessionIds },
          status: 'PRESENT',
          isDeleted: false,
        },
        _count: true,
      }),
    ]);
    const studentCountByGroup = new Map(
      studentCounts.map((c) => [c.groupId, c._count]),
    );
    const presentCountBySession = new Map(
      presentCounts.map((c) => [c.courseSessionId, c._count]),
    );

    return sessions.map((s) => ({
      sessionId: s.id,
      groupId: s.groupId,
      groupName: s.group.name,
      branchId: s.group.branchId,
      courseId: s.group.courseTerm.courseId,
      courseName: s.group.courseTerm.course.name,
      teacherId: s.teachingAssignment.teacherId,
      teacherName: `${s.teachingAssignment.teacher.firstName} ${s.teachingAssignment.teacher.lastName}`,
      roomId: s.roomId,
      roomName: s.room.name,
      date: s.date,
      startTime: s.startTime,
      endTime: s.endTime,
      studentCount: studentCountByGroup.get(s.groupId) ?? 0,
      presentCount: presentCountBySession.get(s.id) ?? 0,
    }));
  }

  /** Full student roster for one session, PRESENT/ABSENT/no-record per student — used by the group attendance table. */
  async getSessionRoster(sessionId: string, user: AuthUser) {
    const session = await this.prisma.courseSession.findFirst({
      where: { id: sessionId, isDeleted: false },
      include: {
        group: { include: { courseTerm: { include: { course: true } } } },
        room: true,
        teachingAssignment: { include: { teacher: true } },
      },
    });
    if (!session) {
      throw new NotFoundException('Course session not found');
    }
    assertBranchAccess(user, session.group.branchId);

    const [enrollments, attendances] = await Promise.all([
      this.prisma.enrollment.findMany({
        // Excludes soft-deleted students from the live roster (BUG-007); their
        // existing attendance rows are preserved and still readable per student.
        where: {
          groupId: session.groupId,
          status: 'ACTIVE',
          isDeleted: false,
          student: { isDeleted: false },
        },
        include: {
          student: {
            select: {
              id: true,
              studentCode: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      }),
      this.prisma.attendance.findMany({
        where: { courseSessionId: sessionId, isDeleted: false },
      }),
    ]);
    const attendanceByStudentId = new Map(
      attendances.map((a) => [a.studentId, a]),
    );

    const students = enrollments
      .map((e) => {
        const attendance = attendanceByStudentId.get(e.studentId);
        return {
          enrollmentId: e.id,
          studentId: e.student.id,
          studentCode: e.student.studentCode,
          firstName: e.student.firstName,
          lastName: e.student.lastName,
          attendanceId: attendance?.id ?? null,
          status: attendance?.status ?? null,
          note: attendance?.note ?? null,
        };
      })
      .sort((a, b) =>
        `${a.lastName}${a.firstName}`.localeCompare(
          `${b.lastName}${b.firstName}`,
        ),
      );

    return {
      session: {
        id: session.id,
        groupId: session.groupId,
        groupName: session.group.name,
        courseName: session.group.courseTerm.course.name,
        teacherName: `${session.teachingAssignment.teacher.firstName} ${session.teachingAssignment.teacher.lastName}`,
        roomName: session.room.name,
        date: session.date,
        startTime: session.startTime,
        endTime: session.endTime,
      },
      students,
    };
  }

  /**
   * Manual PRESENT/ABSENT for one student in one session. Scoped strictly to
   * courseSessionId + studentId, so it can never touch the student's other
   * groups/sessions. Idempotent: re-marking the same status with no note
   * change is a no-op (no duplicate row, no spurious updatedAt bump).
   */
  async markAttendance(dto: MarkAttendanceDto, user: AuthUser) {
    const session = await this.prisma.courseSession.findFirst({
      where: { id: dto.courseSessionId, isDeleted: false },
      include: { group: true },
    });
    if (!session) {
      throw new NotFoundException('Course session not found');
    }
    assertBranchAccess(user, session.group.branchId);

    const enrollment = await this.prisma.enrollment.findFirst({
      where: {
        studentId: dto.studentId,
        groupId: session.groupId,
        status: 'ACTIVE',
        isDeleted: false,
      },
    });
    if (!enrollment) {
      throw new NotFoundException(
        "Student is not actively enrolled in this session's group",
      );
    }

    const existing = await this.prisma.attendance.findFirst({
      where: {
        studentId: dto.studentId,
        courseSessionId: dto.courseSessionId,
        isDeleted: false,
      },
    });

    if (existing) {
      const noteChanged =
        dto.note !== undefined && dto.note !== existing.note;
      if (existing.status === dto.status && !noteChanged) {
        return { attendance: existing, wasCreated: false };
      }
      const updated = await this.prisma.attendance.update({
        where: { id: existing.id },
        data: {
          status: dto.status,
          ...(dto.note !== undefined ? { note: dto.note } : {}),
        },
      });
      return { attendance: updated, wasCreated: false };
    }

    const created = await this.prisma.attendance.create({
      data: {
        studentId: dto.studentId,
        enrollmentId: enrollment.id,
        courseSessionId: dto.courseSessionId,
        status: dto.status,
        note: dto.note,
      },
    });
    return { attendance: created, wasCreated: true };
  }

  /** Adds/edits the note on one attendance record — tied to that student+session, never a global student note. */
  async updateNote(
    attendanceId: string,
    dto: UpdateAttendanceNoteDto,
    user: AuthUser,
  ) {
    const attendance = await this.prisma.attendance.findFirst({
      where: { id: attendanceId, isDeleted: false },
      include: { student: true },
    });
    if (!attendance) {
      throw new NotFoundException('Attendance record not found');
    }
    assertBranchAccess(user, attendance.student.branchId);

    return this.prisma.attendance.update({
      where: { id: attendanceId },
      data: { note: dto.note },
    });
  }

  /** Student x session-date attendance matrix for a group's attendance history view. */
  async getGroupHistory(
    groupId: string,
    query: GroupAttendanceHistoryQueryDto,
    user: AuthUser,
  ) {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId, isDeleted: false },
    });
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    assertBranchAccess(user, group.branchId);

    const limit = query.limit ?? 20;

    const recentSessions = await this.prisma.courseSession.findMany({
      where: {
        groupId,
        isDeleted: false,
        // Deliberately NOT filtered by status. Cancelling a session only flips
        // CourseSession.status to CANCELLED (course-sessions.service#cancel) —
        // the row and every Attendance record hanging off it survive. Filtering
        // this read on status: 'SCHEDULED' erased that recorded history from the
        // view, so a group whose sessions had been cancelled showed an empty
        // "attendance register" even though students had really scanned in. Live check-in
        // and today's-session selection keep their own status: 'SCHEDULED'
        // filter — a cancelled session must not accept *new* attendance.
        ...(query.dateFrom || query.dateTo
          ? {
              date: {
                ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
                ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
              },
            }
          : {}),
      },
      orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
      take: limit,
    });
    // Oldest -> newest, so history columns read left to right chronologically.
    const sessions = recentSessions.slice().reverse();
    const sessionIds = sessions.map((s) => s.id);

    const [enrollments, attendances] = await Promise.all([
      this.prisma.enrollment.findMany({
        // Live roster only — soft-deleted students drop out of the history matrix
        // rows (BUG-007), while their recorded attendance stays in the database.
        where: {
          groupId,
          status: 'ACTIVE',
          isDeleted: false,
          student: { isDeleted: false },
        },
        include: {
          student: {
            select: {
              id: true,
              studentCode: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      }),
      sessionIds.length > 0
        ? this.prisma.attendance.findMany({
            where: {
              courseSessionId: { in: sessionIds },
              isDeleted: false,
            },
          })
        : Promise.resolve([]),
    ]);
    const attendanceByKey = new Map(
      attendances.map((a) => [`${a.studentId}:${a.courseSessionId}`, a]),
    );

    const students = enrollments
      .map((e) => ({
        studentId: e.student.id,
        studentCode: e.student.studentCode,
        firstName: e.student.firstName,
        lastName: e.student.lastName,
        records: sessions.map((s) => {
          const a = attendanceByKey.get(`${e.studentId}:${s.id}`);
          return {
            sessionId: s.id,
            attendanceId: a?.id ?? null,
            status: a?.status ?? null,
            note: a?.note ?? null,
          };
        }),
      }))
      .sort((a, b) =>
        `${a.lastName}${a.firstName}`.localeCompare(
          `${b.lastName}${b.firstName}`,
        ),
      );

    return {
      group: { id: group.id, name: group.name },
      sessions: sessions.map((s) => ({
        id: s.id,
        date: s.date,
        startTime: s.startTime,
        endTime: s.endTime,
      })),
      students,
    };
  }
}
