import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { CreateSubjectDto } from './dto/create-subject.dto';
import { UpdateSubjectDto } from './dto/update-subject.dto';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';

@Injectable()
export class SubjectsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateSubjectDto) {
    try {
      return await this.prisma.subject.create({
        data: {
          name: dto.name,
          description: dto.description,
          isActive: dto.isActive ?? true,
        },
      });
    } catch (error) {
      rethrowAsConflict(error, 'A subject with this name already exists');
    }
  }

  async findAll(query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { isDeleted: false };

    const [data, total] = await Promise.all([
      this.prisma.subject.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.subject.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string) {
    const subject = await this.prisma.subject.findFirst({
      where: { id, isDeleted: false },
    });
    if (!subject) {
      throw new NotFoundException('Subject not found');
    }
    return subject;
  }

  async update(id: string, dto: UpdateSubjectDto) {
    await this.findById(id);

    try {
      return await this.prisma.subject.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          isActive: dto.isActive,
        },
      });
    } catch (error) {
      rethrowAsConflict(error, 'A subject with this name already exists');
    }
  }

  async softDelete(id: string) {
    await this.findById(id);

    return this.prisma.subject.update({
      where: { id },
      data: { isDeleted: true, isActive: false },
    });
  }

  async listCourses(id: string) {
    await this.findById(id);

    const links = await this.prisma.courseSubject.findMany({
      where: { subjectId: id, course: { isDeleted: false } },
      include: { course: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return links.map((l) => ({
      id: l.course.id,
      name: l.course.name,
      assignedAt: l.createdAt,
    }));
  }
}
