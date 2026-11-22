import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';
import { rethrowAsConflict } from '../common/prisma-error.util';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll() {
    return this.prisma.branch.findMany({
      where: { isDeleted: false },
      orderBy: { name: 'asc' },
    });
  }

  async findById(id: string) {
    return this.prisma.branch.findFirst({
      where: { id, isDeleted: false },
    });
  }

  private async getActiveOrThrow(id: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { id, isDeleted: false },
    });
    if (!branch) {
      throw new NotFoundException('Branch not found');
    }
    return branch;
  }

  async create(dto: CreateBranchDto) {
    try {
      return await this.prisma.branch.create({
        data: {
          name: dto.name,
          address: dto.address,
          phone: dto.phone,
          code: dto.code,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      rethrowAsConflict(
        error,
        'A branch with this name or code already exists',
      );
    }
  }

  async update(id: string, dto: UpdateBranchDto) {
    await this.getActiveOrThrow(id);

    try {
      return await this.prisma.branch.update({
        where: { id },
        data: {
          name: dto.name,
          address: dto.address,
          phone: dto.phone,
          code: dto.code,
          isActive: dto.isActive,
        },
      });
    } catch (error) {
      rethrowAsConflict(
        error,
        'A branch with this name or code already exists',
      );
    }
  }

  async softDelete(id: string) {
    await this.getActiveOrThrow(id);

    const [users, students, teachers, rooms, groups] = await Promise.all([
      this.prisma.user.count({ where: { branchId: id, isDeleted: false } }),
      this.prisma.student.count({ where: { branchId: id, isDeleted: false } }),
      this.prisma.teacher.count({ where: { branchId: id, isDeleted: false } }),
      this.prisma.room.count({ where: { branchId: id, isDeleted: false } }),
      this.prisma.group.count({ where: { branchId: id, isDeleted: false } }),
    ]);

    const blockers: string[] = [];
    if (users > 0) blockers.push(`${users} user(s)`);
    if (students > 0) blockers.push(`${students} student(s)`);
    if (teachers > 0) blockers.push(`${teachers} teacher(s)`);
    if (rooms > 0) blockers.push(`${rooms} room(s)`);
    if (groups > 0) blockers.push(`${groups} group(s)`);

    if (blockers.length > 0) {
      throw new ConflictException(
        `Cannot delete branch: it still has active ${blockers.join(', ')}. Remove or reassign them first.`,
      );
    }

    return this.prisma.branch.update({
      where: { id },
      data: { isDeleted: true, isActive: false },
    });
  }
}
