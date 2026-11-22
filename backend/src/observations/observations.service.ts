import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import {
  Prisma,
  Specialization,
  UserRole,
} from '../../generated/prisma/client';
import { academyToday } from '../common/academy-time.util';
import {
  formatDateOnly,
  loadCurrentTeacher,
  toDateOnly,
} from '../common/current-teacher.util';
import {
  groupProgressMode,
  oneObservationPerSession,
} from '../common/business-rules.util';
import { PrismaClientLike } from '../common/teaching-assignment.util';
import { withSerializableRetry } from '../common/transaction-retry.util';
import { CreateObservationDto } from './dto/create-observation.dto';
import { UpdateObservationDto } from './dto/update-observation.dto';
import { ListMyObservationsQueryDto } from './dto/list-my-observations-query.dto';
import { ListObservationsQueryDto } from './dto/list-observations-query.dto';

const OBSERVATION_INCLUDE = {
  teacher: { select: { id: true, firstName: true, lastName: true } },
  group: { select: { id: true, name: true } },
} satisfies Prisma.ObservationInclude;

type ObservationRow = Prisma.ObservationGetPayload<{
  include: typeof OBSERVATION_INCLUDE;
}>;

/** Everything a printed observation shows, read through the observation's own relations. */
const PRINT_INCLUDE = {
  teacher: { select: { id: true, firstName: true, lastName: true } },
  group: {
    select: {
      id: true,
      name: true,
      branch: { select: { name: true } },
      courseTerm: {
        select: { course: { select: { name: true, specializations: true } } },
      },
    },
  },
  courseSession: { select: { date: true, startTime: true, endTime: true } },
} satisfies Prisma.ObservationInclude;

type PrintRow = Prisma.ObservationGetPayload<{ include: typeof PRINT_INCLUDE }>;

const DUPLICATE_SESSION_MESSAGE =
  'You have already submitted an observation for this session — update it instead';

/** Which course specialization each specialization-manager role follows. */
const MANAGER_SPECIALIZATION: Partial<Record<UserRole, Specialization>> = {
  [UserRole.CODING_MANAGER]: Specialization.CODING,
  [UserRole.ROBOTICS_MANAGER]: Specialization.ROBOTICS,
  [UserRole.LANGUAGES_MANAGER]: Specialization.LANGUAGES,
};

@Injectable()
export class ObservationsService {
  constructor(private readonly prisma: PrismaService) {}

  private toResponse(row: ObservationRow) {
    return {
      id: row.id,
      date: formatDateOnly(row.date),
      goals: row.goals,
      content: row.content,
      problems: row.problems,
      progress: row.progress,
      courseSessionId: row.courseSessionId,
      teacher: row.teacher,
      group: row.group,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  private dateRange(
    query: ListMyObservationsQueryDto,
  ): Prisma.DateTimeFilter | undefined {
    const bounds: Prisma.DateTimeFilter[] = [];
    if (query.year) {
      bounds.push({
        gte: toDateOnly(`${query.year}-01-01`),
        lte: toDateOnly(`${query.year}-12-31`),
      });
    }
    if (query.dateFrom) bounds.push({ gte: toDateOnly(query.dateFrom) });
    if (query.dateTo) bounds.push({ lte: toDateOnly(query.dateTo) });
    if (bounds.length === 0) return undefined;

    // year + dateFrom/dateTo narrow each other rather than one overriding the other.
    const gte = bounds
      .map((b) => b.gte as Date | undefined)
      .filter((d): d is Date => !!d)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const lte = bounds
      .map((b) => b.lte as Date | undefined)
      .filter((d): d is Date => !!d)
      .sort((a, b) => a.getTime() - b.getTime())[0];
    return { ...(gte ? { gte } : {}), ...(lte ? { lte } : {}) };
  }

  private async assertTeachesGroup(teacherId: string, groupId: string) {
    const assignment = await this.prisma.teachingAssignment.findFirst({
      where: {
        teacherId,
        groupId,
        isDeleted: false,
        group: { isDeleted: false },
      },
      select: { id: true },
    });
    if (!assignment) {
      // Same answer whether the group does not exist or belongs to someone else,
      // so the endpoint cannot be used to probe for other teachers' group ids.
      throw new ForbiddenException('You do not teach this group');
    }
  }

  /**
   * Decides which CourseSession (if any) an observation points at.
   * An explicit id is verified against the teacher, the group and the date. Without
   * one, the observation is linked only when the match is unambiguous.
   */
  private async resolveCourseSessionId(params: {
    teacherId: string;
    groupId: string;
    date: Date;
    courseSessionId?: string;
  }): Promise<string | null> {
    if (params.courseSessionId) {
      const session = await this.prisma.courseSession.findFirst({
        where: { id: params.courseSessionId, isDeleted: false },
        include: { teachingAssignment: { select: { teacherId: true } } },
      });
      if (!session) {
        throw new NotFoundException('Course session not found');
      }
      if (
        session.groupId !== params.groupId ||
        session.teachingAssignment.teacherId !== params.teacherId
      ) {
        throw new ForbiddenException(
          'This session does not belong to you and this group',
        );
      }
      if (session.status === 'CANCELLED') {
        throw new BadRequestException('This session was cancelled');
      }
      if (session.date.getTime() !== params.date.getTime()) {
        throw new BadRequestException(
          'Observation date does not match the session date',
        );
      }
      return session.id;
    }

    const candidates = await this.prisma.courseSession.findMany({
      where: {
        groupId: params.groupId,
        date: params.date,
        status: 'SCHEDULED',
        isDeleted: false,
        teachingAssignment: { teacherId: params.teacherId },
      },
      select: { id: true },
      take: 2,
    });
    return candidates.length === 1 ? candidates[0].id : null;
  }

  /**
   * Business rule, on by default: a teacher files one observation per course session
   * (OBSERVATION_ONE_PER_SESSION). Session-less observations are never limited.
   */
  private async assertSessionNotReported(
    db: PrismaClientLike,
    teacherId: string,
    courseSessionId: string | null | undefined,
    excludeObservationId?: string,
  ) {
    if (!courseSessionId || !oneObservationPerSession()) return;

    const existing = await db.observation.findFirst({
      where: {
        teacherId,
        courseSessionId,
        ...(excludeObservationId ? { id: { not: excludeObservationId } } : {}),
      },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException(DUPLICATE_SESSION_MESSAGE);
    }
  }

  /** Check-then-write under Serializable isolation, so two concurrent submissions cannot both pass the check. */
  private writeAtomically<T>(
    run: (tx: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    return withSerializableRetry(() =>
      this.prisma.$transaction(run, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }),
    );
  }

  // ==========================================================
  // Own observations — the teacher is always the authenticated one
  // ==========================================================

  async create(dto: CreateObservationDto, user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    await this.assertTeachesGroup(teacher.id, dto.groupId);

    const date = toDateOnly(dto.date);
    const courseSessionId = await this.resolveCourseSessionId({
      teacherId: teacher.id,
      groupId: dto.groupId,
      date,
      courseSessionId: dto.courseSessionId,
    });

    const created = await this.writeAtomically(async (tx) => {
      await this.assertSessionNotReported(tx, teacher.id, courseSessionId);
      return tx.observation.create({
        data: {
          teacherId: teacher.id,
          groupId: dto.groupId,
          courseSessionId,
          date,
          goals: dto.goals,
          content: dto.content,
          problems: dto.problems || null,
          progress: dto.progress,
        },
        include: OBSERVATION_INCLUDE,
      });
    });
    return this.toResponse(created);
  }

  async findMine(query: ListMyObservationsQueryDto, user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const date = this.dateRange(query);
    const where: Prisma.ObservationWhereInput = {
      teacherId: teacher.id,
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(date ? { date } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.observation.findMany({
        where,
        include: OBSERVATION_INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.observation.count({ where }),
    ]);

    return {
      data: rows.map((row) => this.toResponse(row)),
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  /** 404 — not 403 — for someone else's observation, so ids cannot be probed. */
  private async findOwnOrThrow(id: string, teacherId: string) {
    const observation = await this.prisma.observation.findFirst({
      where: { id, teacherId },
      include: OBSERVATION_INCLUDE,
    });
    if (!observation) {
      throw new NotFoundException('Observation not found');
    }
    return observation;
  }

  async findOneMine(id: string, user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    return this.toResponse(await this.findOwnOrThrow(id, teacher.id));
  }

  async updateMine(id: string, dto: UpdateObservationDto, user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    const existing = await this.findOwnOrThrow(id, teacher.id);

    const relink = dto.date !== undefined || dto.courseSessionId !== undefined;
    const date = dto.date ? toDateOnly(dto.date) : existing.date;
    const courseSessionId = relink
      ? await this.resolveCourseSessionId({
          teacherId: teacher.id,
          groupId: existing.groupId,
          date,
          courseSessionId: dto.courseSessionId,
        })
      : undefined;

    const updated = await this.writeAtomically(async (tx) => {
      if (relink) {
        await this.assertSessionNotReported(
          tx,
          teacher.id,
          courseSessionId,
          id,
        );
      }
      return tx.observation.update({
        where: { id },
        data: {
          date: relink ? date : undefined,
          courseSessionId,
          goals: dto.goals,
          content: dto.content,
          problems:
            dto.problems === undefined ? undefined : dto.problems || null,
          progress: dto.progress,
        },
        include: OBSERVATION_INCLUDE,
      });
    });
    return this.toResponse(updated);
  }

  // ==========================================================
  // Pedagogical monitoring — manager roles and SUPER_ADMIN
  // ==========================================================

  /**
   * SUPER_ADMIN sees every branch (optionally narrowed by branchId). A manager role
   * is a teacher account, so it is scoped to that teacher's own branch — the same
   * branch-isolation rule every other module applies to non-SUPER_ADMIN callers.
   *
   * Branch isolation is not specialization isolation: PEDAGOGIES follows every
   * course of the branch, while ROBOTICS_MANAGER / CODING_MANAGER /
   * LANGUAGES_MANAGER only follow groups whose course carries their own
   * specialization among Course.specializations. Both come from the database, never from the request.
   */
  private async monitoringScope(
    user: AuthUser,
    requestedBranchId?: string,
  ): Promise<{ branchId?: string; where: Prisma.ObservationWhereInput }> {
    if (user.role === UserRole.SUPER_ADMIN) {
      return {
        branchId: requestedBranchId,
        where: requestedBranchId
          ? { teacher: { branchId: requestedBranchId } }
          : {},
      };
    }
    const { branchId } = await loadCurrentTeacher(this.prisma, user);
    const specialization = MANAGER_SPECIALIZATION[user.role];
    return {
      branchId,
      where: {
        teacher: { branchId },
        ...(specialization
          ? {
              group: {
                courseTerm: {
                  course: { specializations: { has: specialization } },
                },
              },
            }
          : {}),
      },
    };
  }

  async findAll(query: ListObservationsQueryDto, user: AuthUser) {
    const scope = await this.monitoringScope(user, query.branchId);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const date = this.dateRange(query);
    const terms = (query.search ?? '').trim().split(/\s+/).filter(Boolean);

    const where: Prisma.ObservationWhereInput = {
      ...scope.where,
      ...(query.teacherId ? { teacherId: query.teacherId } : {}),
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(date ? { date } : {}),
      // Every word must match somewhere, so "sara benali" finds the teacher.
      AND: terms.map((term) => ({
        OR: [
          { teacher: { firstName: { contains: term, mode: 'insensitive' } } },
          { teacher: { lastName: { contains: term, mode: 'insensitive' } } },
          { group: { name: { contains: term, mode: 'insensitive' } } },
        ],
      })),
    };

    const [rows, total] = await Promise.all([
      this.prisma.observation.findMany({
        where,
        include: OBSERVATION_INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.observation.count({ where }),
    ]);

    return {
      data: rows.map((row) => this.toResponse(row)),
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async stats(user: AuthUser, requestedBranchId?: string) {
    const { branchId, where: scope } = await this.monitoringScope(
      user,
      requestedBranchId,
    );

    const today = academyToday();
    const monthStart = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
    );
    const nextMonthStart = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1),
    );

    const [activeTeacherCount, observationsThisMonth, aggregate] =
      await Promise.all([
        this.prisma.teacher.count({
          where: {
            isDeleted: false,
            isActive: true,
            ...(branchId ? { branchId } : {}),
          },
        }),
        this.prisma.observation.count({
          where: { ...scope, date: { gte: monthStart, lt: nextMonthStart } },
        }),
        this.prisma.observation.aggregate({
          where: scope,
          _avg: { progress: true },
        }),
      ]);

    return {
      activeTeacherCount,
      observationsThisMonth,
      averageProgress:
        aggregate._avg.progress === null
          ? null
          : Math.round(aggregate._avg.progress),
    };
  }

  // ==========================================================
  // Printing — the same visibility rules as the screens above
  // ==========================================================

  private toPrint(row: PrintRow) {
    const course = row.group.courseTerm.course;
    return {
      id: row.id,
      date: formatDateOnly(row.date),
      goals: row.goals,
      content: row.content,
      problems: row.problems,
      progress: row.progress,
      teacher: row.teacher,
      group: { id: row.group.id, name: row.group.name },
      branch: row.group.branch,
      course: { name: course.name },
      specializations: course.specializations,
      session: row.courseSession
        ? {
            date: formatDateOnly(row.courseSession.date),
            startTime: row.courseSession.startTime,
            endTime: row.courseSession.endTime,
          }
        : null,
      updatedAt: row.updatedAt,
    };
  }

  /** One of the caller's own observations — 404 for anyone else's. */
  async printMine(id: string, user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    const row = await this.prisma.observation.findFirst({
      where: { id, teacherId: teacher.id },
      include: PRINT_INCLUDE,
    });
    if (!row) {
      throw new NotFoundException('Observation not found');
    }
    return this.toPrint(row);
  }

  /**
   * Observations chosen from the monitoring list. Every id must be inside the
   * caller's own scope: if even one is not, the whole export is a 404 — a
   * selection can never be used to pull a record the caller could not list.
   */
  async printMonitored(ids: string[], user: AuthUser) {
    const scope = await this.monitoringScope(user);
    const rows = await this.prisma.observation.findMany({
      where: { ...scope.where, id: { in: ids } },
      include: PRINT_INCLUDE,
    });
    if (rows.length !== ids.length) {
      throw new NotFoundException('Observation not found');
    }
    // In the order they were asked for.
    return ids.map((id) => this.toPrint(rows.find((row) => row.id === id)!));
  }

  private groupProgressFrom(rows: PrintRow[]) {
    const mode = groupProgressMode();
    // rows are newest first.
    const progress =
      rows.length === 0
        ? null
        : mode === 'latest'
          ? rows[0].progress
          : Math.round(
              rows.reduce((sum, row) => sum + row.progress, 0) / rows.length,
            );
    return {
      progress,
      progressMode: mode,
      observations: rows.map((row) => ({
        date: formatDateOnly(row.date),
        progress: row.progress,
        goals: row.goals,
        content: row.content,
        problems: row.problems,
        teacher: row.teacher,
      })),
    };
  }

  private async groupHeader(groupId: string) {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId, isDeleted: false },
      select: {
        id: true,
        name: true,
        branch: { select: { name: true } },
        courseTerm: {
          select: { course: { select: { name: true, specializations: true } } },
        },
      },
    });
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    return {
      group: { id: group.id, name: group.name },
      branch: group.branch,
      course: { name: group.courseTerm.course.name },
      specializations: group.courseTerm.course.specializations,
    };
  }

  /**
   * A teacher's progress record for one of their own groups: the same figure the
   * "My groups" card shows, with the teacher's observations it is computed from.
   */
  async printGroupProgressMine(groupId: string, user: AuthUser) {
    const teacher = await loadCurrentTeacher(this.prisma, user);
    await this.assertTeachesGroup(teacher.id, groupId);

    const [header, rows] = await Promise.all([
      this.groupHeader(groupId),
      this.prisma.observation.findMany({
        where: { groupId, teacherId: teacher.id },
        include: PRINT_INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);
    return {
      ...header,
      teacher: { firstName: teacher.firstName, lastName: teacher.lastName },
      ...this.groupProgressFrom(rows),
    };
  }

  /**
   * A group's progress record for the monitoring roles. The group itself must be
   * reachable in the caller's scope (branch, and specialization for a
   * specialization manager) — otherwise 404, with or without observations.
   */
  async printGroupProgressMonitored(groupId: string, user: AuthUser) {
    const scope = await this.monitoringScope(user);
    const groupWhere = (scope.where.group ?? {}) as Prisma.GroupWhereInput;
    const visible = await this.prisma.group.findFirst({
      where: {
        ...groupWhere,
        id: groupId,
        isDeleted: false,
        ...(scope.branchId ? { branchId: scope.branchId } : {}),
      },
      select: { id: true },
    });
    if (!visible) {
      throw new NotFoundException('Group not found');
    }

    const [header, rows] = await Promise.all([
      this.groupHeader(groupId),
      this.prisma.observation.findMany({
        where: { ...scope.where, groupId },
        include: PRINT_INCLUDE,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      }),
    ]);
    return { ...header, teacher: null, ...this.groupProgressFrom(rows) };
  }
}
