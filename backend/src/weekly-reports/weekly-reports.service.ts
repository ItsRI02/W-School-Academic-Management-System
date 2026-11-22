import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import {
  Prisma,
  Specialization,
  UserRole,
  WeeklyReportEventType,
  WeeklyReportStatus,
} from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';
import { academyToday } from '../common/academy-time.util';
import {
  formatDateOnly,
  loadCurrentTeacher,
  toDateOnly,
} from '../common/current-teacher.util';
import { isUniqueConstraintError } from '../common/prisma-error.util';
import { PrismaClientLike } from '../common/teaching-assignment.util';
import {
  currentWeekStart,
  reportClock,
  weeklyReportDeadlineDisplayTime,
  weeklyReportWindow,
  weekStartOf,
} from '../common/weekly-report-rules.util';
import { NOTIFICATION_TYPES } from '../notifications/email.templates';
import {
  NotificationInput,
  NotificationsService,
} from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { BackgroundWorkerService } from './background-worker.service';
import { CreateWeeklyReportDto } from './dto/create-weekly-report.dto';
import {
  ListMyWeeklyReportsQueryDto,
  ListWeeklyReportsQueryDto,
  WeekQueryDto,
} from './dto/list-weekly-reports-query.dto';
import { SaveWeeklyReportDto } from './dto/save-weekly-report.dto';

export const REPORT_INCLUDE = {
  teacher: {
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      user: { select: { id: true, email: true } },
    },
  },
  group: {
    select: {
      id: true,
      name: true,
      branch: { select: { id: true, name: true, code: true } },
      courseTerm: {
        select: {
          id: true,
          name: true,
          course: { select: { id: true, name: true, specializations: true } },
        },
      },
    },
  },
  subject: { select: { id: true, name: true } },
  reviewedBy: { select: { id: true, firstName: true, lastName: true } },
} satisfies Prisma.WeeklyReportInclude;

export type ReportWithRelations = Prisma.WeeklyReportGetPayload<{
  include: typeof REPORT_INCLUDE;
}>;

/** Which course specialization each specialization-manager role follows. */
const MANAGER_SPECIALIZATION: Partial<Record<UserRole, Specialization>> = {
  [UserRole.CODING_MANAGER]: Specialization.CODING,
  [UserRole.ROBOTICS_MANAGER]: Specialization.ROBOTICS,
  [UserRole.LANGUAGES_MANAGER]: Specialization.LANGUAGES,
};

/** The reviewer's branch and (for a specialization manager) specialization — from the database. */
export type ReviewScope = {
  branchId?: string;
  specialization?: Specialization;
};

/** Statuses in which the teacher owns the content and may edit it. */
const EDITABLE: WeeklyReportStatus[] = [
  WeeklyReportStatus.DRAFT,
  WeeklyReportStatus.RETURNED,
];
/** Statuses waiting for a reviewer. */
const AWAITING_REVIEW: WeeklyReportStatus[] = [
  WeeklyReportStatus.SUBMITTED,
  WeeklyReportStatus.RESUBMITTED,
];

const CONTENT_FIELDS = [
  'previousSessionDate',
  'previousContent',
  'previousGoals',
  'previousProgress',
  'previousProblems',
  'previousNotes',
  'nextSessionDate',
  'nextContent',
  'nextGoals',
  'nextMaterials',
] as const;

/** What a report must contain before it can be submitted. */
const REQUIRED_TO_SUBMIT = [
  'previousSessionDate',
  'previousContent',
  'previousGoals',
  'previousProgress',
  'nextContent',
  'nextGoals',
] as const;

function fullName(person: { firstName: string; lastName: string }): string {
  return `${person.firstName} ${person.lastName}`.trim();
}

/** Blank text is "not provided": it is stored as NULL, never as "". */
function text(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/**
 * Live teaching assignments whose teacher owes a weekly report: an active teacher,
 * in an active group, of an active term of an active course.
 *
 * The term's start/end dates are deliberately not consulted: a term whose end date
 * was never extended would silently stop every reminder for groups that are still
 * running. Closing a group, a term or a course (isActive = false) is what ends
 * its reports.
 */
export function expectedAssignmentWhere(): Prisma.TeachingAssignmentWhereInput {
  return {
    isDeleted: false,
    teacher: { isDeleted: false, isActive: true },
    subject: { isDeleted: false },
    group: {
      isDeleted: false,
      isActive: true,
      courseTerm: {
        isDeleted: false,
        isActive: true,
        course: { isDeleted: false, isActive: true },
      },
    },
  };
}

@Injectable()
export class WeeklyReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly worker: BackgroundWorkerService,
  ) {}

  // ==========================================================
  // Shapes
  // ==========================================================

  private weekInfo(weekStart: Date, now: Date = reportClock.now()) {
    const window = weeklyReportWindow(weekStart);
    return {
      weekStart: formatDateOnly(window.weekStart),
      weekEnd: formatDateOnly(window.weekEnd),
      // The cutoff instant: a report submitted before it is on time.
      deadline: window.deadline.toISOString(),
      // The same deadline for people: the last day and minute a report is on time.
      deadlineDate: formatDateOnly(window.deadlineDate),
      deadlineTime: weeklyReportDeadlineDisplayTime(),
      isPastDeadline: now.getTime() >= window.deadline.getTime(),
      timezone: window.timezone,
    };
  }

  /** `forReviewer` adds what only a reviewer may see (sync state is added by the controller for SUPER_ADMIN). */
  toResponse(report: ReportWithRelations) {
    const course = report.group.courseTerm.course;
    return {
      id: report.id,
      weekStart: formatDateOnly(report.weekStart),
      deadline: weeklyReportWindow(report.weekStart).deadline.toISOString(),
      status: report.status,
      isLate: report.isLate,
      teacher: {
        id: report.teacher.id,
        firstName: report.teacher.firstName,
        lastName: report.teacher.lastName,
      },
      group: { id: report.group.id, name: report.group.name },
      branch: report.group.branch,
      course: { id: course.id, name: course.name },
      // Every specialization of the course — empty when it has none.
      specializations: course.specializations,
      subject: report.subject,
      previousSessionDate: report.previousSessionDate
        ? formatDateOnly(report.previousSessionDate)
        : null,
      previousContent: report.previousContent,
      previousGoals: report.previousGoals,
      previousProgress: report.previousProgress,
      previousProblems: report.previousProblems,
      previousNotes: report.previousNotes,
      nextSessionDate: report.nextSessionDate
        ? formatDateOnly(report.nextSessionDate)
        : null,
      nextContent: report.nextContent,
      nextGoals: report.nextGoals,
      nextMaterials: report.nextMaterials,
      firstSubmittedAt: report.firstSubmittedAt,
      submittedAt: report.submittedAt,
      reviewedAt: report.reviewedAt,
      reviewedBy: report.reviewedBy
        ? { id: report.reviewedBy.id, name: fullName(report.reviewedBy) }
        : null,
      reviewNote: report.reviewNote,
      createdAt: report.createdAt,
      updatedAt: report.updatedAt,
    };
  }

  private async eventsOf(reportId: string) {
    const events = await this.prisma.weeklyReportEvent.findMany({
      where: { reportId },
      orderBy: { createdAt: 'asc' },
      include: { actor: { select: { firstName: true, lastName: true } } },
    });
    return events.map((event) => ({
      id: event.id,
      type: event.type,
      note: event.note,
      actorName: event.actor ? fullName(event.actor) : null,
      // The report content exactly as it stood when this event happened.
      snapshot: event.snapshot,
      createdAt: event.createdAt,
    }));
  }

  private snapshot(report: ReportWithRelations): Prisma.InputJsonValue {
    const response = this.toResponse(report);
    return Object.fromEntries(
      CONTENT_FIELDS.map((field) => [field, response[field]]),
    );
  }

  // ==========================================================
  // Teacher — own reports only. The teacher is always resolved from the session.
  // ==========================================================

  /** Normalises "any day of the week" to that week's first day; refuses a future week. */
  private resolveWeek(requested?: string): Date {
    const current = currentWeekStart();
    if (!requested) return current;
    const weekStart = weekStartOf(toDateOnly(requested));
    if (weekStart.getTime() > current.getTime()) {
      throw new BadRequestException(
        'A weekly report cannot be written for a future week',
      );
    }
    return weekStart;
  }

  /** The current week at a glance: what is due, what is done, what is missing. */
  async currentForTeacher(user: AuthUser, query: WeekQueryDto) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    const weekStart = this.resolveWeek(query.weekStart);
    const today = academyToday();

    const [assignments, reports] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where: {
          ...expectedAssignmentWhere(),
          teacherId: teacher.id,
        },
        include: {
          subject: { select: { id: true, name: true } },
          group: {
            select: {
              id: true,
              name: true,
              courseTerm: {
                select: {
                  course: {
                    select: { id: true, name: true, specializations: true },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ group: { name: 'asc' } }, { subject: { name: 'asc' } }],
      }),
      this.prisma.weeklyReport.findMany({
        where: { teacherId: teacher.id, weekStart },
        include: REPORT_INCLUDE,
      }),
    ]);

    const items = await Promise.all(
      assignments.map(async (assignment) => {
        const sessionWhere = {
          teachingAssignmentId: assignment.id,
          isDeleted: false,
          status: { not: 'CANCELLED' as const },
        };
        // Real sessions from the timetable, offered as defaults for the two dates.
        const [lastSession, nextSession] = await Promise.all([
          this.prisma.courseSession.findFirst({
            where: { ...sessionWhere, date: { lte: today } },
            orderBy: [{ date: 'desc' }, { startTime: 'desc' }],
            select: { id: true, date: true, startTime: true, endTime: true },
          }),
          this.prisma.courseSession.findFirst({
            where: { ...sessionWhere, date: { gt: today } },
            orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
            select: { id: true, date: true, startTime: true, endTime: true },
          }),
        ]);
        const report = reports.find(
          (r) =>
            r.groupId === assignment.groupId &&
            r.subjectId === assignment.subjectId,
        );
        const session = (s: typeof lastSession) =>
          s
            ? {
                id: s.id,
                date: formatDateOnly(s.date),
                startTime: s.startTime,
                endTime: s.endTime,
              }
            : null;
        return {
          group: { id: assignment.group.id, name: assignment.group.name },
          subject: assignment.subject,
          course: {
            id: assignment.group.courseTerm.course.id,
            name: assignment.group.courseTerm.course.name,
          },
          specializations: assignment.group.courseTerm.course.specializations,
          lastSession: session(lastSession),
          nextSession: session(nextSession),
          report: report ? this.toResponse(report) : null,
        };
      }),
    );

    const submitted = items.filter(
      (item) => item.report && item.report.firstSubmittedAt,
    ).length;
    return {
      week: this.weekInfo(weekStart),
      expected: items.length,
      submitted,
      missing: items.length - submitted,
      needsCorrection: items.filter(
        (item) => item.report?.status === WeeklyReportStatus.RETURNED,
      ).length,
      items,
    };
  }

  async listMine(user: AuthUser, query: ListMyWeeklyReportsQueryDto) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where: Prisma.WeeklyReportWhereInput = {
      teacherId: teacher.id,
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...(query.weekStart
        ? { weekStart: weekStartOf(toDateOnly(query.weekStart)) }
        : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.weeklyReport.findMany({
        where,
        include: REPORT_INCLUDE,
        orderBy: [{ weekStart: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.weeklyReport.count({ where }),
    ]);
    return {
      data: rows.map((row) => this.toResponse(row)),
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  /** A report of the authenticated teacher — 404 for anyone else's, so ids cannot be probed. */
  private async loadOwn(db: PrismaClientLike, user: AuthUser, id: string) {
    const teacher = await loadCurrentTeacher(db, user);
    const report = await db.weeklyReport.findFirst({
      where: { id, teacherId: teacher.id },
      include: REPORT_INCLUDE,
    });
    if (!report) {
      throw new NotFoundException('Weekly report not found');
    }
    return report;
  }

  async getMine(user: AuthUser, id: string) {
    const report = await this.loadOwn(this.prisma, user, id);
    return { ...this.toResponse(report), events: await this.eventsOf(id) };
  }

  private contentData(dto: SaveWeeklyReportDto) {
    return {
      previousSessionDate:
        dto.previousSessionDate === undefined
          ? undefined
          : toDateOnly(dto.previousSessionDate),
      previousContent: text(dto.previousContent),
      previousGoals: text(dto.previousGoals),
      previousProgress: dto.previousProgress,
      previousProblems: text(dto.previousProblems),
      previousNotes: text(dto.previousNotes),
      nextSessionDate:
        dto.nextSessionDate === undefined
          ? undefined
          : toDateOnly(dto.nextSessionDate),
      nextContent: text(dto.nextContent),
      nextGoals: text(dto.nextGoals),
      nextMaterials: text(dto.nextMaterials),
    };
  }

  async create(user: AuthUser, dto: CreateWeeklyReportDto) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    const weekStart = this.resolveWeek(dto.weekStart);

    // The group and subject are only accepted as one of this teacher's own live
    // teaching assignments — never because the browser sent their ids.
    const assignment = await this.prisma.teachingAssignment.findFirst({
      where: {
        teacherId: teacher.id,
        groupId: dto.groupId,
        subjectId: dto.subjectId,
        isDeleted: false,
        group: { isDeleted: false },
        subject: { isDeleted: false },
      },
      select: { id: true },
    });
    if (!assignment) {
      throw new ForbiddenException(
        'You do not teach this subject in this group',
      );
    }

    let id: string;
    try {
      id = await this.prisma.$transaction(async (tx) => {
        const created = await tx.weeklyReport.create({
          data: {
            teacherId: teacher.id,
            groupId: dto.groupId,
            subjectId: dto.subjectId,
            weekStart,
            ...this.contentData(dto),
          },
          select: { id: true },
        });
        if (dto.submit) await this.submitInTransaction(tx, user, created.id);
        return created.id;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException(
          'A weekly report already exists for this group, subject and week — open it instead of creating another',
        );
      }
      throw error;
    }

    if (dto.submit) this.worker.kick();
    return this.getMine(user, id);
  }

  async update(user: AuthUser, id: string, dto: SaveWeeklyReportDto) {
    const report = await this.loadOwn(this.prisma, user, id);
    if (!EDITABLE.includes(report.status)) {
      throw new ConflictException(
        'A submitted report can only be changed after it is returned for correction',
      );
    }
    // Conditional on the status read above, so a review landing in between wins.
    const updated = await this.prisma.weeklyReport.updateMany({
      where: { id, status: report.status },
      data: this.contentData(dto),
    });
    if (updated.count !== 1) {
      throw new ConflictException('This report was changed — reload it');
    }
    return this.getMine(user, id);
  }

  async submit(user: AuthUser, id: string) {
    await this.prisma.$transaction((tx) =>
      this.submitInTransaction(tx, user, id),
    );
    // Emails are the worker's job; the report is already saved.
    this.worker.kick();
    return this.getMine(user, id);
  }

  /**
   * DRAFT → SUBMITTED, or RETURNED → RESUBMITTED. In one transaction: the status
   * change, the history event with a content snapshot and the
   * notification rows — so none of them can exist without the others.
   */
  private async submitInTransaction(
    tx: Prisma.TransactionClient,
    user: AuthUser,
    id: string,
  ) {
    const report = await this.loadOwn(tx, user, id);
    if (!EDITABLE.includes(report.status)) {
      throw new ConflictException('This report has already been submitted');
    }

    const missing = REQUIRED_TO_SUBMIT.filter(
      (field) => report[field] === null || report[field] === undefined,
    );
    if (missing.length > 0) {
      throw new BadRequestException(
        `The report is incomplete — missing: ${missing.join(', ')}`,
      );
    }

    const now = reportClock.now();
    const resubmission = report.status === WeeklyReportStatus.RETURNED;
    const window = weeklyReportWindow(report.weekStart);
    // Lateness is decided once, by the first submission, and never changes.
    const isLate = report.firstSubmittedAt
      ? report.isLate
      : now.getTime() >= window.deadline.getTime();

    const changed = await tx.weeklyReport.updateMany({
      where: { id, status: report.status },
      data: {
        status: resubmission
          ? WeeklyReportStatus.RESUBMITTED
          : WeeklyReportStatus.SUBMITTED,
        isLate,
        firstSubmittedAt: report.firstSubmittedAt ?? now,
        submittedAt: now,
      },
    });
    if (changed.count !== 1) {
      throw new ConflictException('This report was changed — reload it');
    }

    const event = await tx.weeklyReportEvent.create({
      data: {
        reportId: id,
        type: resubmission
          ? WeeklyReportEventType.RESUBMITTED
          : WeeklyReportEventType.SUBMITTED,
        actorId: user.userId,
        snapshot: this.snapshot(report),
      },
      select: { id: true },
    });

    const base = this.notificationData(report, { isLate });
    const reviewers = await this.reviewerRecipients(tx, report);
    const items: NotificationInput[] = reviewers.map((reviewer) => ({
      type: NOTIFICATION_TYPES.SUBMITTED,
      dedupeKey: `${event.id}:submitted:${reviewer.id}`,
      recipientEmail: reviewer.email,
      recipientName: reviewer.name,
      recipientId: reviewer.id,
      reportId: id,
      data: {
        ...base,
        recipientName: reviewer.name,
        isResubmission: resubmission,
      },
    }));
    items.push({
      type: NOTIFICATION_TYPES.CONFIRMATION,
      dedupeKey: `${event.id}:confirmation`,
      ...this.teacherRecipient(report),
      reportId: id,
      data: { ...base, recipientName: fullName(report.teacher) },
    });
    await this.notifications.enqueue(tx, items);
  }

  // ==========================================================
  // Reviewers — SUPER_ADMIN and the manager roles, each inside its own scope
  // ==========================================================

  /**
   * What the caller may follow up, derived from the session and the database only:
   *   SUPER_ADMIN        every branch, every specialization
   *   PEDAGOGIES         own branch, every specialization
   *   *_MANAGER          own branch, courses carrying its own specialization
   *                      (a CODING + ROBOTICS course is followed by both managers)
   * A manager role is a teacher account, so its branch is its Teacher's branch.
   */
  async reviewScope(user: AuthUser): Promise<ReviewScope> {
    if (user.role === UserRole.SUPER_ADMIN) return {};
    const teacher = await loadCurrentTeacher(this.prisma, user);
    if (user.role === UserRole.PEDAGOGIES)
      return { branchId: teacher.branchId };

    const specialization = MANAGER_SPECIALIZATION[user.role];
    if (!specialization) {
      throw new ForbiddenException(
        'This role has no access to weekly report follow-up',
      );
    }
    return { branchId: teacher.branchId, specialization };
  }

  /** The group filter that expresses a scope, optionally narrowed by the caller's own filters. */
  private groupScope(
    scope: ReviewScope,
    filters: { branchId?: string; specialization?: Specialization } = {},
  ): Prisma.GroupWhereInput {
    // A requested value can only narrow: the scope's own value always wins.
    const branchId = scope.branchId ?? filters.branchId;
    const specialization = scope.specialization ?? filters.specialization;
    if (
      scope.specialization &&
      filters.specialization &&
      filters.specialization !== scope.specialization
    ) {
      // Asking for another specialization yields nothing rather than an error.
      return { id: { in: [] } };
    }
    return {
      ...(branchId ? { branchId } : {}),
      // `has`: the course carries this specialization, alone or among others.
      ...(specialization
        ? {
            courseTerm: {
              course: { specializations: { has: specialization } },
            },
          }
        : {}),
    };
  }

  async list(user: AuthUser, query: ListWeeklyReportsQueryDto) {
    const scope = await this.reviewScope(user);
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const terms = (query.search ?? '').trim().split(/\s+/).filter(Boolean);

    const submitted: Prisma.DateTimeNullableFilter = {};
    if (query.submittedFrom) submitted.gte = toDateOnly(query.submittedFrom);
    if (query.submittedTo) {
      submitted.lt = new Date(
        toDateOnly(query.submittedTo).getTime() + 24 * 60 * 60 * 1000,
      );
    }

    const where: Prisma.WeeklyReportWhereInput = {
      // A draft is the teacher's private working copy until it is submitted.
      status: query.status
        ? query.status === WeeklyReportStatus.DRAFT
          ? { in: [] }
          : query.status
        : { not: WeeklyReportStatus.DRAFT },
      group: this.groupScope(scope, query),
      ...(query.teacherId ? { teacherId: query.teacherId } : {}),
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(query.weekStart
        ? { weekStart: weekStartOf(toDateOnly(query.weekStart)) }
        : {}),
      ...(query.late === undefined ? {} : { isLate: query.late }),
      ...(Object.keys(submitted).length ? { submittedAt: submitted } : {}),
      AND: terms.map((term) => ({
        OR: [
          { teacher: { firstName: { contains: term, mode: 'insensitive' } } },
          { teacher: { lastName: { contains: term, mode: 'insensitive' } } },
          { group: { name: { contains: term, mode: 'insensitive' } } },
        ],
      })),
    };

    const [rows, total] = await Promise.all([
      this.prisma.weeklyReport.findMany({
        where,
        include: REPORT_INCLUDE,
        orderBy: [{ weekStart: 'desc' }, { submittedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.weeklyReport.count({ where }),
    ]);
    return {
      data: rows.map((row) => this.toResponse(row)),
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  /** A submitted report inside the caller's scope — 404 otherwise, so ids cannot be probed. */
  private async loadForReview(
    db: PrismaClientLike,
    user: AuthUser,
    id: string,
  ) {
    const scope = await this.reviewScope(user);
    const report = await db.weeklyReport.findFirst({
      where: {
        id,
        status: { not: WeeklyReportStatus.DRAFT },
        group: this.groupScope(scope),
      },
      include: REPORT_INCLUDE,
    });
    if (!report) {
      throw new NotFoundException('Weekly report not found');
    }
    return report;
  }

  async getForReview(user: AuthUser, id: string) {
    const report = await this.loadForReview(this.prisma, user, id);
    return { ...this.toResponse(report), events: await this.eventsOf(id) };
  }

  /** Assignments in scope that owe a report for the week and have not submitted one. */
  async missing(user: AuthUser, query: WeekQueryDto) {
    const scope = await this.reviewScope(user);
    const weekStart = query.weekStart
      ? weekStartOf(toDateOnly(query.weekStart))
      : currentWeekStart();
    const rows = await this.missingAssignments(weekStart, scope, query);
    return {
      week: this.weekInfo(weekStart),
      total: rows.length,
      data: rows.map((row) => ({
        teacher: {
          id: row.teacher.id,
          firstName: row.teacher.firstName,
          lastName: row.teacher.lastName,
          hasEmail: !!(row.teacher.user?.email ?? row.teacher.email),
        },
        group: { id: row.group.id, name: row.group.name },
        branch: row.group.branch,
        course: row.group.courseTerm.course,
        specializations: row.group.courseTerm.course.specializations,
        subject: row.subject,
        // A draft exists but was never sent: still missing, but worth knowing.
        hasDraft: row.hasDraft,
      })),
    };
  }

  /** Shared by the reviewer view and the reminder job, so both mean the same thing by "missing". */
  async missingAssignments(
    weekStart: Date,
    scope: ReviewScope = {},
    filters: { branchId?: string } = {},
  ) {
    const expected = expectedAssignmentWhere();

    const [assignments, reports] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where: {
          ...expected,
          group: {
            ...(expected.group as Prisma.GroupWhereInput),
            ...this.groupScope(scope, filters),
          },
        },
        include: {
          teacher: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              email: true,
              branchId: true,
              user: { select: { id: true, email: true } },
            },
          },
          subject: { select: { id: true, name: true } },
          group: {
            select: {
              id: true,
              name: true,
              branch: { select: { id: true, name: true, code: true } },
              courseTerm: {
                select: {
                  course: {
                    select: { id: true, name: true, specializations: true },
                  },
                },
              },
            },
          },
        },
        orderBy: [
          { teacher: { lastName: 'asc' } },
          { teacher: { firstName: 'asc' } },
          { group: { name: 'asc' } },
        ],
      }),
      this.prisma.weeklyReport.findMany({
        where: { weekStart },
        select: {
          teacherId: true,
          groupId: true,
          subjectId: true,
          firstSubmittedAt: true,
        },
      }),
    ]);

    const key = (r: {
      teacherId: string;
      groupId: string;
      subjectId: string;
    }) => `${r.teacherId}|${r.groupId}|${r.subjectId}`;
    const submitted = new Set(
      reports.filter((r) => r.firstSubmittedAt).map(key),
    );
    const drafts = new Set(reports.filter((r) => !r.firstSubmittedAt).map(key));

    return assignments
      .filter((assignment) => !submitted.has(key(assignment)))
      .map((assignment) => ({
        ...assignment,
        hasDraft: drafts.has(key(assignment)),
      }));
  }

  /** Counts for the week, in scope: the header of every follow-up screen. */
  async summary(user: AuthUser, query: WeekQueryDto) {
    const scope = await this.reviewScope(user);
    const weekStart = query.weekStart
      ? weekStartOf(toDateOnly(query.weekStart))
      : currentWeekStart();
    const group = this.groupScope(scope, query);

    const [byStatus, late, missing] = await Promise.all([
      this.prisma.weeklyReport.groupBy({
        by: ['status'],
        where: { weekStart, status: { not: WeeklyReportStatus.DRAFT }, group },
        _count: { _all: true },
      }),
      this.prisma.weeklyReport.count({
        where: {
          weekStart,
          isLate: true,
          firstSubmittedAt: { not: null },
          group,
        },
      }),
      this.missingAssignments(weekStart, scope, query),
    ]);

    const count = (status: WeeklyReportStatus) =>
      byStatus.find((row) => row.status === status)?._count._all ?? 0;
    const submitted = byStatus.reduce((n, row) => n + row._count._all, 0);
    return {
      week: this.weekInfo(weekStart),
      scope: {
        branchId: scope.branchId ?? null,
        specialization: scope.specialization ?? null,
      },
      expected: submitted + missing.length,
      submitted,
      missing: missing.length,
      late,
      awaitingReview:
        count(WeeklyReportStatus.SUBMITTED) +
        count(WeeklyReportStatus.RESUBMITTED),
      returned: count(WeeklyReportStatus.RETURNED),
      reviewed: count(WeeklyReportStatus.REVIEWED),
    };
  }

  async review(user: AuthUser, id: string, note?: string) {
    await this.decide(
      user,
      id,
      WeeklyReportStatus.REVIEWED,
      text(note) ?? null,
    );
    this.worker.kick();
    return this.getForReview(user, id);
  }

  async returnForCorrection(user: AuthUser, id: string, note: string) {
    const reason = text(note);
    if (!reason) {
      throw new BadRequestException('A note is required to return a report');
    }
    await this.decide(user, id, WeeklyReportStatus.RETURNED, reason);
    this.worker.kick();
    return this.getForReview(user, id);
  }

  /** SUBMITTED / RESUBMITTED → REVIEWED or RETURNED. The role is checked by the route; the scope here. */
  private async decide(
    user: AuthUser,
    id: string,
    status: 'REVIEWED' | 'RETURNED',
    note: string | null,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const report = await this.loadForReview(tx, user, id);
      if (!AWAITING_REVIEW.includes(report.status)) {
        throw new ConflictException(
          'Only a submitted report that is awaiting review can be reviewed or returned',
        );
      }

      const changed = await tx.weeklyReport.updateMany({
        where: { id, status: report.status },
        data: {
          status,
          reviewedAt: new Date(),
          reviewedById: user.userId,
          reviewNote: note,
        },
      });
      if (changed.count !== 1) {
        throw new ConflictException('This report was changed — reload it');
      }

      const event = await tx.weeklyReportEvent.create({
        data: {
          reportId: id,
          type:
            status === WeeklyReportStatus.RETURNED
              ? WeeklyReportEventType.RETURNED
              : WeeklyReportEventType.REVIEWED,
          actorId: user.userId,
          note,
          snapshot: this.snapshot(report),
        },
        select: { id: true },
      });

      const actor = await tx.user.findUnique({
        where: { id: user.userId },
        select: { firstName: true, lastName: true },
      });
      const base = {
        ...this.notificationData(report, { isLate: report.isLate }),
        note,
        reviewerName: actor ? fullName(actor) : undefined,
      };
      const items: NotificationInput[] = [
        {
          type:
            status === WeeklyReportStatus.RETURNED
              ? NOTIFICATION_TYPES.RETURNED
              : NOTIFICATION_TYPES.REVIEWED,
          dedupeKey: `${event.id}:teacher`,
          ...this.teacherRecipient(report),
          reportId: id,
          data: { ...base, recipientName: fullName(report.teacher) },
        },
      ];
      if (status === WeeklyReportStatus.RETURNED) {
        // The other people following this report learn it went back, not only the teacher.
        const reviewers = await this.reviewerRecipients(tx, report);
        for (const reviewer of reviewers) {
          if (reviewer.id === user.userId) continue;
          items.push({
            type: NOTIFICATION_TYPES.RETURNED_COPY,
            dedupeKey: `${event.id}:copy:${reviewer.id}`,
            recipientEmail: reviewer.email,
            recipientName: reviewer.name,
            recipientId: reviewer.id,
            reportId: id,
            data: { ...base, recipientName: reviewer.name },
          });
        }
      }
      await this.notifications.enqueue(tx, items);
    });
  }

  // ==========================================================
  // Printing — the same visibility rules as the screens above
  // ==========================================================

  /** One of the caller's own reports (a draft included) — 404 for anyone else's. */
  async printMine(user: AuthUser, id: string) {
    return this.toResponse(await this.loadOwn(this.prisma, user, id));
  }

  /**
   * Reports chosen from the follow-up list. Every id must be a submitted report
   * inside the caller's own scope: if even one is not, the whole export is a
   * 404 — a selection can never pull a report the caller could not open.
   */
  async printForReview(user: AuthUser, ids: string[]) {
    const scope = await this.reviewScope(user);
    const rows = await this.prisma.weeklyReport.findMany({
      where: {
        id: { in: ids },
        status: { not: WeeklyReportStatus.DRAFT },
        group: this.groupScope(scope),
      },
      include: REPORT_INCLUDE,
    });
    if (rows.length !== ids.length) {
      throw new NotFoundException('Weekly report not found');
    }
    // In the order they were asked for.
    return ids.map((id) => this.toResponse(rows.find((row) => row.id === id)!));
  }

  // ==========================================================
  // Shared pieces
  // ==========================================================

  private notificationData(
    report: ReportWithRelations,
    extra: { isLate: boolean },
  ) {
    const window = weeklyReportWindow(report.weekStart);
    return {
      teacherName: fullName(report.teacher),
      groupName: report.group.name,
      subjectName: report.subject.name,
      weekStart: formatDateOnly(report.weekStart),
      deadlineText: `${formatDateOnly(window.deadlineDate)} ${weeklyReportDeadlineDisplayTime()}`,
      timezone: window.timezone,
      isLate: extra.isLate,
    };
  }

  /** The teacher's login email, else the contact email on the teacher record, else none. */
  private teacherRecipient(report: ReportWithRelations) {
    return {
      recipientEmail:
        report.teacher.user?.email ?? report.teacher.email ?? null,
      recipientName: fullName(report.teacher),
      recipientId: report.teacher.user?.id ?? null,
    };
  }

  /** Who is told about a report: every SUPER_ADMIN, and the Pedagogy Managers of its branch. */
  async reviewerRecipients(
    db: PrismaClientLike,
    report: { group: { branch: { id: string } } },
  ) {
    const users = await db.user.findMany({
      where: {
        isDeleted: false,
        isActive: true,
        OR: [
          { role: UserRole.SUPER_ADMIN },
          {
            role: UserRole.PEDAGOGIES,
            teacher: {
              isDeleted: false,
              isActive: true,
              branchId: report.group.branch.id,
            },
          },
        ],
      },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
    return users.map((u) => ({ id: u.id, email: u.email, name: fullName(u) }));
  }
}
