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
} from '../common/teaching-assignment.util';
import { CreateScheduleDto } from './dto/create-schedule.dto';
import { UpdateScheduleDto } from './dto/update-schedule.dto';
import { ListSchedulesQueryDto } from './dto/list-schedules-query.dto';

@Injectable()
export class SchedulesService {
  constructor(private readonly prisma: PrismaService) {}

  private assertValidRange(startTime: string, endTime: string) {
    if (startTime >= endTime) {
      throw new BadRequestException('endTime must be after startTime');
    }
  }

  // Assignment and room preconditions now come from the shared helper that
  // CourseSessions uses, so the recurring pattern can no longer be created under
  // weaker rules than the dated occurrences generated from it (P2-005).

  private async assertNoConflicts(
    tx: Prisma.TransactionClient,
    params: {
      groupId: string;
      roomId: string;
      teacherId: string;
      dayOfWeek: number;
      startTime: string;
      endTime: string;
      excludeId?: string;
    },
  ) {
    // Schedules belonging to a soft-deleted group are history, not live bookings —
    // see the matching comment in CourseSessionsService.assertNoConflicts (BUG-009).
    const liveGroup = { group: { isDeleted: false } };

    const [groupSlots, roomSlots, teacherSlots] = await Promise.all([
      tx.schedule.findMany({
        where: {
          groupId: params.groupId,
          dayOfWeek: params.dayOfWeek,
          isDeleted: false,
          id: { not: params.excludeId },
          ...liveGroup,
        },
      }),
      tx.schedule.findMany({
        where: {
          roomId: params.roomId,
          dayOfWeek: params.dayOfWeek,
          isDeleted: false,
          id: { not: params.excludeId },
          ...liveGroup,
        },
      }),
      tx.schedule.findMany({
        where: {
          dayOfWeek: params.dayOfWeek,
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
        'This group already has an overlapping schedule on this day',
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
        'This room is already booked for an overlapping time on this day',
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
        'This teacher already has an overlapping schedule on this day',
      );
    }
  }

  async create(dto: CreateScheduleDto, user: AuthUser) {
    this.assertValidRange(dto.startTime, dto.endTime);

    const ta = await loadUsableTeachingAssignment(
      this.prisma,
      dto.teachingAssignmentId,
    );
    assertBranchAccess(user, ta.group.branchId);
    const room = await loadUsableRoom(
      this.prisma,
      dto.roomId,
      ta.group.branchId,
    );

    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await this.assertNoConflicts(tx, {
            groupId: ta.groupId,
            roomId: room.id,
            teacherId: ta.teacherId,
            dayOfWeek: dto.dayOfWeek,
            startTime: dto.startTime,
            endTime: dto.endTime,
          });

          return tx.schedule.create({
            data: {
              groupId: ta.groupId,
              teachingAssignmentId: ta.id,
              roomId: room.id,
              dayOfWeek: dto.dayOfWeek,
              startTime: dto.startTime,
              endTime: dto.endTime,
            },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async findAll(query: ListSchedulesQueryDto, user: AuthUser) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const branchId =
      user.role === UserRole.ADMIN
        ? (user.branchId ?? '__none__')
        : query.branchId;

    const where: Prisma.ScheduleWhereInput = {
      isDeleted: false,
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(query.roomId ? { roomId: query.roomId } : {}),
      ...(query.teacherId
        ? { teachingAssignment: { teacherId: query.teacherId } }
        : {}),
      ...(branchId ? { group: { branchId } } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.schedule.findMany({
        where,
        orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.schedule.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const schedule = await this.prisma.schedule.findFirst({
      where: { id, isDeleted: false },
      include: { group: true },
    });
    if (!schedule) {
      throw new NotFoundException('Schedule not found');
    }
    assertBranchAccess(user, schedule.group.branchId);
    return schedule;
  }

  async update(id: string, dto: UpdateScheduleDto, user: AuthUser) {
    const schedule = await this.findById(id, user);

    const startTime = dto.startTime ?? schedule.startTime;
    const endTime = dto.endTime ?? schedule.endTime;
    const dayOfWeek = dto.dayOfWeek ?? schedule.dayOfWeek;
    this.assertValidRange(startTime, endTime);

    const ta = await this.prisma.teachingAssignment.findUniqueOrThrow({
      where: { id: schedule.teachingAssignmentId },
    });
    const roomId = dto.roomId ?? schedule.roomId;
    const room = await loadUsableRoom(
      this.prisma,
      roomId,
      schedule.group.branchId,
    );

    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          await this.assertNoConflicts(tx, {
            groupId: schedule.groupId,
            roomId: room.id,
            teacherId: ta.teacherId,
            dayOfWeek,
            startTime,
            endTime,
            excludeId: id,
          });

          return tx.schedule.update({
            where: { id },
            data: { roomId: room.id, dayOfWeek, startTime, endTime },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async softDelete(id: string, user: AuthUser) {
    await this.findById(id, user);

    return this.prisma.schedule.update({
      where: { id },
      data: { isDeleted: true },
    });
  }
}
