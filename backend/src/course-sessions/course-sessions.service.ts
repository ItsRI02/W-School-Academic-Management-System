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
import { timeRangesOverlap } from '../common/time-range.util';
import { withSerializableRetry } from '../common/transaction-retry.util';
import {
  loadUsableRoom,
  loadUsableTeachingAssignment,
  type PrismaClientLike,
} from '../common/teaching-assignment.util';
import { TeachingAssignmentsService } from '../teaching-assignments/teaching-assignments.service';
import { CreateCourseSessionDto } from './dto/create-course-session.dto';
import { UpdateCourseSessionDto } from './dto/update-course-session.dto';
import { ListCourseSessionsQueryDto } from './dto/list-course-sessions-query.dto';

@Injectable()
export class CourseSessionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly teachingAssignments: TeachingAssignmentsService,
  ) {}

  private assertValidRange(startTime: string, endTime: string) {
    if (startTime >= endTime) {
      throw new BadRequestException('endTime must be after startTime');
    }
  }

  private async assertNoConflicts(
    tx: Prisma.TransactionClient,
    params: {
      groupId: string;
      roomId: string;
      teacherId: string;
      date: Date;
      startTime: string;
      endTime: string;
      excludeId?: string;
    },
  ) {
    // A soft-deleted group's sessions are history, not bookings: leaving them in the
    // conflict set let a deleted group hold its room and its teacher's calendar
    // forever, with no way to see or release the slot (BUG-009). The rows are left
    // untouched so reporting still sees them.
    const liveGroup = { group: { isDeleted: false } };

    const [groupSlots, roomSlots, teacherSlots] = await Promise.all([
      tx.courseSession.findMany({
        where: {
          groupId: params.groupId,
          date: params.date,
          status: 'SCHEDULED',
          isDeleted: false,
          id: { not: params.excludeId },
          ...liveGroup,
        },
      }),
      tx.courseSession.findMany({
        where: {
          roomId: params.roomId,
          date: params.date,
          status: 'SCHEDULED',
          isDeleted: false,
          id: { not: params.excludeId },
          ...liveGroup,
        },
      }),
      tx.courseSession.findMany({
        where: {
          date: params.date,
          status: 'SCHEDULED',
          isDeleted: false,
          id: { not: params.excludeId },
          teachingAssignment: { teacherId: params.teacherId },
          ...liveGroup,
        },
      }),
    ]);

    if (
      groupSlots.some((s) =>
        timeRangesOverlap(
          params.startTime,
          params.endTime,
          s.startTime,
          s.endTime,
        ),
      )
    ) {
      throw new ConflictException(
        'This group already has an overlapping session on this date',
      );
    }
    if (
      roomSlots.some((s) =>
        timeRangesOverlap(
          params.startTime,
          params.endTime,
          s.startTime,
          s.endTime,
        ),
      )
    ) {
      throw new ConflictException(
        'This room is already booked for an overlapping time on this date',
      );
    }
    if (
      teacherSlots.some((s) =>
        timeRangesOverlap(
          params.startTime,
          params.endTime,
          s.startTime,
          s.endTime,
        ),
      )
    ) {
      throw new ConflictException(
        'This teacher already has an overlapping session on this date',
      );
    }
  }

  /**
   * Resolves the assignment this session is for, inside the caller's transaction.
   *
   * Two accepted shapes. `teachingAssignmentId` addresses an existing assignment.
   * `teacherId` + `subjectId` + `groupId` lets the server find-or-create it — which is
   * what the session form uses, so that a room clash or an invalid time rolls the new
   * assignment back with the rest of the transaction instead of stranding it in the
   * group (P2-003). Either way the assignment's preconditions, including the subject's
   * state and the teacher's current qualification, are re-checked (P2-004).
   */
  private async resolveAssignment(
    tx: PrismaClientLike,
    dto: CreateCourseSessionDto,
    user: AuthUser,
  ) {
    if (dto.teachingAssignmentId) {
      const ta = await loadUsableTeachingAssignment(
        tx,
        dto.teachingAssignmentId,
      );
      assertBranchAccess(user, ta.group.branchId);
      return ta;
    }

    const { assignment } = await this.teachingAssignments.resolveForSessionWithin(
      tx,
      {
        teacherId: dto.teacherId!,
        subjectId: dto.subjectId!,
        groupId: dto.groupId!,
      },
      user,
    );

    // Re-loaded through the shared guard so the find-or-create path gets exactly the
    // same preconditions as the by-id path, including the branch check.
    const ta = await loadUsableTeachingAssignment(tx, assignment.id);
    assertBranchAccess(user, ta.group.branchId);
    return ta;
  }

  private assertAssignmentSelector(dto: CreateCourseSessionDto) {
    const hasId = !!dto.teachingAssignmentId;
    const hasTriple = !!(dto.teacherId && dto.subjectId && dto.groupId);

    if (hasId === hasTriple) {
      throw new BadRequestException(
        'Provide either teachingAssignmentId, or all three of teacherId, subjectId and groupId — not both and not neither.',
      );
    }
  }

  async create(dto: CreateCourseSessionDto, user: AuthUser) {
    this.assertValidRange(dto.startTime, dto.endTime);
    this.assertAssignmentSelector(dto);

    const date = new Date(dto.date);

    return withSerializableRetry(
      () =>
        this.prisma.$transaction(
          async (tx) => {
            const ta = await this.resolveAssignment(tx, dto, user);
            const room = await loadUsableRoom(tx, dto.roomId, ta.group.branchId);

            await this.assertNoConflicts(tx, {
              groupId: ta.groupId,
              roomId: room.id,
              teacherId: ta.teacherId,
              date,
              startTime: dto.startTime,
              endTime: dto.endTime,
            });

            return tx.courseSession.create({
              data: {
                groupId: ta.groupId,
                teachingAssignmentId: ta.id,
                roomId: room.id,
                date,
                startTime: dto.startTime,
                endTime: dto.endTime,
              },
            });
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        ),
      3,
      // The only unique constraint reachable here is the TeachingAssignment triple,
      // which the find-or-create above may hit when two admins schedule the same
      // teacher+module at once. Retrying converges on the winner's row (P2-002).
      { retryOnUniqueConflict: true },
    );
  }

  async findAll(query: ListCourseSessionsQueryDto, user: AuthUser) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const branchId =
      user.role === UserRole.ADMIN
        ? (user.branchId ?? '__none__')
        : query.branchId;

    const where: Prisma.CourseSessionWhereInput = {
      isDeleted: false,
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
      ...(query.teacherId
        ? { teachingAssignment: { teacherId: query.teacherId } }
        : {}),
      ...(query.courseId
        ? { group: { courseTerm: { courseId: query.courseId } } }
        : {}),
      ...(branchId ? { group: { branchId } } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.courseSession.findMany({
        where,
        orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.courseSession.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const session = await this.prisma.courseSession.findFirst({
      where: { id, isDeleted: false },
      include: { group: true },
    });
    if (!session) {
      throw new NotFoundException('Course session not found');
    }
    assertBranchAccess(user, session.group.branchId);
    return session;
  }

  async update(id: string, dto: UpdateCourseSessionDto, user: AuthUser) {
    const session = await this.findById(id, user);
    if (session.status === 'CANCELLED') {
      throw new BadRequestException('Cannot update a cancelled session');
    }

    const startTime = dto.startTime ?? session.startTime;
    const endTime = dto.endTime ?? session.endTime;
    const date = dto.date ? new Date(dto.date) : session.date;
    this.assertValidRange(startTime, endTime);

    const ta = await this.prisma.teachingAssignment.findUniqueOrThrow({
      where: { id: session.teachingAssignmentId },
    });
    const roomId = dto.roomId ?? session.roomId;
    const room = await loadUsableRoom(
      this.prisma,
      roomId,
      session.group.branchId,
    );

    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await this.assertNoConflicts(tx, {
            groupId: session.groupId,
            roomId: room.id,
            teacherId: ta.teacherId,
            date,
            startTime,
            endTime,
            excludeId: id,
          });

          return tx.courseSession.update({
            where: { id },
            data: { roomId: room.id, date, startTime, endTime },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async cancel(id: string, user: AuthUser) {
    const session = await this.findById(id, user);
    if (session.status === 'CANCELLED') {
      return session;
    }

    return this.prisma.courseSession.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
  }
}
