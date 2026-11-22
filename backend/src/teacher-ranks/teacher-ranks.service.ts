import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { CreateTeacherRankDto } from './dto/create-teacher-rank.dto';
import { UpdateTeacherRankDto } from './dto/update-teacher-rank.dto';

@Injectable()
export class TeacherRanksService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateTeacherRankDto) {
    try {
      return await this.prisma.teacherRank.create({
        data: {
          name: dto.name,
          sortOrder: dto.sortOrder ?? 0,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      rethrowAsConflict(error, 'A rank with this name already exists');
    }
  }

  findAll() {
    return this.prisma.teacherRank.findMany({
      orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    });
  }

  async findById(id: string) {
    const rank = await this.prisma.teacherRank.findUnique({ where: { id } });
    if (!rank) {
      throw new NotFoundException('Rank not found');
    }
    return rank;
  }

  async update(id: string, dto: UpdateTeacherRankDto) {
    await this.findById(id);

    try {
      return await this.prisma.teacherRank.update({
        where: { id },
        data: {
          name: dto.name,
          sortOrder: dto.sortOrder,
          isActive: dto.isActive,
        },
      });
    } catch (error) {
      rethrowAsConflict(error, 'A rank with this name already exists');
    }
  }

  async remove(id: string) {
    await this.findById(id);

    // A rank still held by teachers is not removed out from under them —
    // reassign them or set isActive=false instead.
    const inUse = await this.prisma.teacher.count({ where: { rankId: id } });
    if (inUse > 0) {
      throw new ConflictException(
        `This rank is assigned to ${inUse} teacher(s) — reassign them or deactivate the rank instead`,
      );
    }

    return this.prisma.teacherRank.delete({ where: { id } });
  }
}
