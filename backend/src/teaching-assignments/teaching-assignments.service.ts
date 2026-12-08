import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { UserRole, Prisma } from '../../generated/prisma/client';
import { assertBranchAccess } from '../common/branch-scope.util';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { withSerializableRetry } from '../common/transaction-retry.util';
import type { PrismaClientLike } from '../common/teaching-assignment.util';
import { CreateTeachingAssignmentDto } from './dto/create-teaching-assignment.dto';
import { UpdateTeachingAssignmentDto } from './dto/update-teaching-assignment.dto';
import { ListTeachingAssignmentsQueryDto } from './dto/list-teaching-assignments-query.dto';

const DUPLICATE_MESSAGE =
  'This teacher is already assigned to this subject for this group';
const NOT_QUALIFIED_MESSAGE =
  'This teacher is not registered to teach this subject';
const NOT_IN_GROUP_MESSAGE = "This teacher is not one of this group's teachers";

@Injectable()
export class TeachingAssignmentsService {
  constructor(private readonly prisma: PrismaService) {}

  private toResponse(
    row: {
      id: string;
      teacherId: string;
      subjectId: string;
      groupId: string;
      isDeleted: boolean;
      createdAt: Date;
      updatedAt: Date;
    },
    branchId: string,
  ) {
    return {
      id: row.id,
      teacherId: row.teacherId,
      subjectId: row.subjectId,
      groupId: row.groupId,
      branchId,
      isDeleted: row.isDeleted,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  /** The request-scoped client, or a transaction client when one is supplied. */
  private db(tx?: PrismaClientLike): PrismaClientLike {
    return tx ?? this.prisma;
  }

  private async loadGroup(id: string, tx?: PrismaClientLike) {
    const group = await this.db(tx).group.findFirst({
      where: { id, isDeleted: false },
    });
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    if (!group.isActive) {
      throw new BadRequestException('Group is not active');
    }
    return group;
  }

  private async loadTeacher(
    id: string,
    branchId: string,
    tx?: PrismaClientLike,
  ) {
    const teacher = await this.db(tx).teacher.findFirst({
      where: { id, isDeleted: false },
    });
    if (!teacher) {
      throw new NotFoundException('Teacher not found');
    }
    if (!teacher.isActive) {
      throw new BadRequestException('Teacher is not active');
    }
    if (teacher.branchId !== branchId) {
      throw new BadRequestException(
        "Teacher's branch does not match the group's branch",
      );
    }
    return teacher;
  }

  private async loadSubject(id: string, tx?: PrismaClientLike) {
    const subject = await this.db(tx).subject.findFirst({
      where: { id, isDeleted: false },
    });
    if (!subject) {
      throw new NotFoundException('Subject not found');
    }
    if (!subject.isActive) {
      throw new BadRequestException('Subject is not active');
    }
    return subject;
  }

  /**
   * The Teacher/Subject/Group triple is only meaningful if the teacher is
   * actually registered to teach that subject (TeacherSubject) — otherwise a
   * manipulated request could create a TeachingAssignment for a
   * teacher+subject combination the frontend never offered. Independent of
   * whatever the frontend already filtered.
   */
  private async assertTeacherTeachesSubject(
    teacherId: string,
    subjectId: string,
    tx?: PrismaClientLike,
  ) {
    const link = await this.db(tx).teacherSubject.findUnique({
      where: { teacherId_subjectId: { teacherId, subjectId } },
    });
    if (!link) {
      throw new BadRequestException(NOT_QUALIFIED_MESSAGE);
    }
  }

  async create(dto: CreateTeachingAssignmentDto, user: AuthUser) {
    // Serializable + retry-on-P2002: two concurrent creates of the same triple would
    // otherwise leave the loser with a raw P2002 (500). On retry the loser reads the
    // row the winner inserted and returns the intended 409 instead (P2-002).
    const { assignment, branchId } = await withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            const group = await this.loadGroup(dto.groupId, tx);
            assertBranchAccess(user, group.branchId);

            const teacher = await this.loadTeacher(
              dto.teacherId,
              group.branchId,
              tx,
            );
            const subject = await this.loadSubject(dto.subjectId, tx);
            await this.assertTeacherTeachesSubject(teacher.id, subject.id, tx);

            // The unique constraint on [teacherId, subjectId, groupId] is unconditional (unlike
            // Enrollment). A soft-deleted row with the same triple prevents a raw INSERT, so
            // check manually and reactivate instead of attempting an insert that would fail (same pattern as
            // GuardiansService.link).
            const existing = await tx.teachingAssignment.findFirst({
              where: {
                teacherId: teacher.id,
                subjectId: subject.id,
                groupId: group.id,
              },
            });

            if (existing && !existing.isDeleted) {
              throw new ConflictException(DUPLICATE_MESSAGE);
            }

            if (existing) {
              const reactivated = await tx.teachingAssignment.update({
                where: { id: existing.id },
                data: { isDeleted: false },
              });
              return { assignment: reactivated, branchId: group.branchId };
            }

            const created = await tx.teachingAssignment.create({
              data: {
                teacherId: teacher.id,
                subjectId: subject.id,
                groupId: group.id,
              },
            });
            return { assignment: created, branchId: group.branchId };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      3,
      { retryOnUniqueConflict: true },
    );

    return this.toResponse(assignment, branchId);
  }

  /**
   * Used by Session/Schedule creation, which only ever offers a teacher
   * already shown as belonging to the selected group, and a subject already
   * shown as taught by that teacher — but both are re-checked here
   * independently of whatever the frontend displayed, with two distinct,
   * explainable failures instead of one generic error:
   *   - the teacher has no TeachingAssignment at all in this group yet
   *     (never added to it) → NOT_IN_GROUP_MESSAGE
   *   - the teacher is in the group but is not registered to teach this
   *     particular subject (TeacherSubject) → NOT_QUALIFIED_MESSAGE
   * When both checks pass, the exact (teacher, subject, group) triple is
   * looked up — and created/reactivated if this specific combination was
   * never provisioned yet — so the caller always gets back a usable
   * teachingAssignmentId for POST /course-sessions or POST /schedules.
   */
  /**
   * The find-or-create half of resolveForSession, runnable inside a caller's
   * transaction. Session creation uses that so a failure further along — a room
   * clash, an invalid time — rolls back the assignment this may have just created
   * instead of leaving it orphaned in the group (P2-003).
   *
   * Concurrency-unsafe on its own: two callers can both pass the existence check and
   * then collide on the unique triple. That collision aborts the surrounding Postgres
   * transaction and cannot be recovered from inside it, so every caller must wrap this
   * in withSerializableRetry(..., { retryOnUniqueConflict: true }) — the retry's read
   * then finds the row the winner inserted and the operation becomes idempotent
   * (P2-002).
   */
  async resolveForSessionWithin(
    tx: PrismaClientLike,
    dto: CreateTeachingAssignmentDto,
    user: AuthUser,
  ) {
    const group = await this.loadGroup(dto.groupId, tx);
    assertBranchAccess(user, group.branchId);

    const teacher = await this.loadTeacher(dto.teacherId, group.branchId, tx);

    const inGroup = await tx.teachingAssignment.findFirst({
      where: { teacherId: teacher.id, groupId: group.id, isDeleted: false },
    });
    if (!inGroup) {
      throw new BadRequestException(NOT_IN_GROUP_MESSAGE);
    }

    const subject = await this.loadSubject(dto.subjectId, tx);
    await this.assertTeacherTeachesSubject(teacher.id, subject.id, tx);

    const existing = await tx.teachingAssignment.findFirst({
      where: { teacherId: teacher.id, subjectId: subject.id, groupId: group.id },
    });

    if (existing && !existing.isDeleted) {
      return { assignment: existing, branchId: group.branchId };
    }
    if (existing) {
      const reactivated = await tx.teachingAssignment.update({
        where: { id: existing.id },
        data: { isDeleted: false },
      });
      return { assignment: reactivated, branchId: group.branchId };
    }

    const created = await tx.teachingAssignment.create({
      data: { teacherId: teacher.id, subjectId: subject.id, groupId: group.id },
    });
    return { assignment: created, branchId: group.branchId };
  }

  async resolveForSession(dto: CreateTeachingAssignmentDto, user: AuthUser) {
    const { assignment, branchId } = await withSerializableRetry(
      () =>
        this.prisma.$transaction(
          (tx) => this.resolveForSessionWithin(tx, dto, user),
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      3,
      { retryOnUniqueConflict: true },
    );

    return this.toResponse(assignment, branchId);
  }

  async findAll(query: ListTeachingAssignmentsQueryDto, user: AuthUser) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const branchId =
      user.role === UserRole.ADMIN ? (user.branchId ?? '__none__') : query.branchId;

    const where: Prisma.TeachingAssignmentWhereInput = {
      isDeleted: false,
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(query.teacherId ? { teacherId: query.teacherId } : {}),
      ...(query.subjectId ? { subjectId: query.subjectId } : {}),
      ...(branchId ? { group: { branchId } } : {}),
    };

    const [rows, total] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where,
        include: { group: { select: { branchId: true } } },
        orderBy: { createdAt: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.teachingAssignment.count({ where }),
    ]);

    return {
      data: rows.map((r) => this.toResponse(r, r.group.branchId)),
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const row = await this.prisma.teachingAssignment.findFirst({
      where: { id, isDeleted: false },
      include: { group: { select: { branchId: true } } },
    });
    if (!row) {
      throw new NotFoundException('Teaching assignment not found');
    }
    assertBranchAccess(user, row.group.branchId);
    return this.toResponse(row, row.group.branchId);
  }

  private async loadRaw(id: string, user: AuthUser) {
    const row = await this.prisma.teachingAssignment.findFirst({
      where: { id, isDeleted: false },
      include: { group: true },
    });
    if (!row) {
      throw new NotFoundException('Teaching assignment not found');
    }
    assertBranchAccess(user, row.group.branchId);
    return row;
  }

  async update(id: string, dto: UpdateTeachingAssignmentDto, user: AuthUser) {
    const existing = await this.loadRaw(id, user);

    if (dto.teacherId) {
      await this.loadTeacher(dto.teacherId, existing.group.branchId);
    }
    if (dto.subjectId) {
      await this.loadSubject(dto.subjectId);
    }
    if (dto.teacherId || dto.subjectId) {
      await this.assertTeacherTeachesSubject(
        dto.teacherId ?? existing.teacherId,
        dto.subjectId ?? existing.subjectId,
      );
    }

    try {
      const updated = await this.prisma.teachingAssignment.update({
        where: { id },
        data: {
          teacherId: dto.teacherId,
          subjectId: dto.subjectId,
        },
      });
      return this.toResponse(updated, existing.group.branchId);
    } catch (error) {
      rethrowAsConflict(error, DUPLICATE_MESSAGE);
    }
  }

  async softDelete(id: string, user: AuthUser) {
    const existing = await this.loadRaw(id, user);

    const updated = await this.prisma.teachingAssignment.update({
      where: { id },
      data: { isDeleted: true },
    });
    return this.toResponse(updated, existing.group.branchId);
  }
}
