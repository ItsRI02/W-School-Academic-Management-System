import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { UserRole } from '../../generated/prisma/client';
import {
  assertBranchAccess,
  assertBranchActive,
  resolveBranchId,
} from '../common/branch-scope.util';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { ListRoomsQueryDto } from './dto/list-rooms-query.dto';

@Injectable()
export class RoomsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateRoomDto, user: AuthUser) {
    const branchId = resolveBranchId(user, dto.branchId);
    await assertBranchActive(this.prisma, branchId);

    try {
      return await this.prisma.room.create({
        data: {
          branchId,
          name: dto.name,
          capacity: dto.capacity,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      rethrowAsConflict(
        error,
        'A room with this name already exists in this branch',
      );
    }
  }

  async findAll(query: ListRoomsQueryDto, user: AuthUser) {
    const branchId =
      user.role === UserRole.ADMIN ? user.branchId : query.branchId;
    if (user.role === UserRole.ADMIN && !branchId) {
      return {
        data: [],
        meta: { page: 1, limit: query.limit ?? 20, total: 0, pageCount: 0 },
      };
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { isDeleted: false, ...(branchId ? { branchId } : {}) };

    const [data, total] = await Promise.all([
      this.prisma.room.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.room.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const room = await this.prisma.room.findFirst({
      where: { id, isDeleted: false },
    });
    if (!room) {
      throw new NotFoundException('Room not found');
    }
    assertBranchAccess(user, room.branchId);
    return room;
  }

  async update(id: string, dto: UpdateRoomDto, user: AuthUser) {
    await this.findById(id, user);

    try {
      return await this.prisma.room.update({
        where: { id },
        data: {
          name: dto.name,
          capacity: dto.capacity,
          isActive: dto.isActive,
        },
      });
    } catch (error) {
      rethrowAsConflict(
        error,
        'A room with this name already exists in this branch',
      );
    }
  }

  async softDelete(id: string, user: AuthUser) {
    await this.findById(id, user);

    return this.prisma.room.update({
      where: { id },
      data: { isDeleted: true, isActive: false },
    });
  }
}
