import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { Prisma, Specialization } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { CreateCourseTermDto } from './dto/create-course-term.dto';
import { UpdateCourseTermDto } from './dto/update-course-term.dto';

/** The list without repeats, in the enum's own order — or undefined when none was sent. */
function uniqueSpecializations(
  values: Specialization[] | undefined,
): Specialization[] | undefined {
  if (values === undefined) return undefined;
  return Object.values(Specialization).filter((value) =>
    values.includes(value),
  );
}

@Injectable()
export class CoursesService {
  constructor(private readonly prisma: PrismaService) {}

  // ------------------------------------------------------------- courses

  /**
   * Course.name is unique across every row, including soft-deleted ones — and a
   * deleted course is invisible in the application. Without this, "delete a course,
   * then create one with the same name" answered 409 "already exists" for a course
   * nobody could see, and the name could never be used again.
   *
   * The deleted row is kept (its terms, groups and enrollments still point at it);
   * it only hands its name over, at the moment a live course needs it, and stays
   * recognisable by its old name plus a marker. A name held by a live course is
   * untouched, so a genuine duplicate is still a 409.
   */
  private async releaseNameFromDeletedCourse(
    tx: Prisma.TransactionClient,
    name: string,
  ) {
    const holder = await tx.course.findFirst({
      where: { name, isDeleted: true },
      select: { id: true },
    });
    if (!holder) return;

    const marker = ` (deleted ${holder.id.slice(0, 8)})`;
    await tx.course.update({
      where: { id: holder.id },
      data: { name: `${name.slice(0, 150 - marker.length)}${marker}` },
    });
  }

  async create(dto: CreateCourseDto) {
    try {
      return await this.prisma.$transaction(async (tx) => {
        await this.releaseNameFromDeletedCourse(tx, dto.name);
        return tx.course.create({
          data: {
            name: dto.name,
            description: dto.description,
            isActive: dto.isActive ?? true,
            specializations: uniqueSpecializations(dto.specializations) ?? [],
          },
        });
      });
    } catch (error) {
      rethrowAsConflict(error, 'A course with this name already exists');
    }
  }

  async findAll(query: PaginationQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { isDeleted: false };

    const [data, total] = await Promise.all([
      this.prisma.course.findMany({
        where,
        orderBy: { name: 'asc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.course.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string) {
    const course = await this.prisma.course.findFirst({
      where: { id, isDeleted: false },
    });
    if (!course) {
      throw new NotFoundException('Course not found');
    }
    return course;
  }

  async update(id: string, dto: UpdateCourseDto) {
    await this.findById(id);

    try {
      return await this.prisma.$transaction(async (tx) => {
        if (dto.name !== undefined) {
          await this.releaseNameFromDeletedCourse(tx, dto.name);
        }
        return tx.course.update({
          where: { id },
          data: {
            name: dto.name,
            description: dto.description,
            isActive: dto.isActive,
            // undefined leaves the list as is; [] clears it; anything else replaces it whole.
            specializations: uniqueSpecializations(dto.specializations),
          },
        });
      });
    } catch (error) {
      rethrowAsConflict(error, 'A course with this name already exists');
    }
  }

  async softDelete(id: string) {
    await this.findById(id);
    return this.prisma.course.update({
      where: { id },
      data: { isDeleted: true, isActive: false },
    });
  }

  // ------------------------------------------------------------- subjects

  async listSubjects(courseId: string) {
    await this.findById(courseId);

    const links = await this.prisma.courseSubject.findMany({
      where: { courseId, subject: { isDeleted: false } },
      include: { subject: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return links.map((l) => ({
      id: l.subject.id,
      name: l.subject.name,
      assignedAt: l.createdAt,
    }));
  }

  async addSubject(courseId: string, subjectId: string) {
    await this.findById(courseId);

    const subject = await this.prisma.subject.findFirst({
      where: { id: subjectId, isDeleted: false },
    });
    if (!subject) {
      throw new NotFoundException('Subject not found');
    }

    try {
      await this.prisma.courseSubject.create({ data: { courseId, subjectId } });
    } catch (error) {
      rethrowAsConflict(
        error,
        'This subject is already attached to this course',
      );
    }

    return this.listSubjects(courseId);
  }

  async removeSubject(courseId: string, subjectId: string) {
    await this.findById(courseId);

    const link = await this.prisma.courseSubject.findUnique({
      where: { courseId_subjectId: { courseId, subjectId } },
    });
    if (!link) {
      throw new NotFoundException(
        'This subject is not attached to this course',
      );
    }

    await this.prisma.courseSubject.delete({
      where: { courseId_subjectId: { courseId, subjectId } },
    });
    return this.listSubjects(courseId);
  }

  // ------------------------------------------------------------- teachers (read-only; mutated via TeachersService)

  async listTeachers(courseId: string) {
    await this.findById(courseId);

    const links = await this.prisma.courseTeacher.findMany({
      where: { courseId, teacher: { isDeleted: false } },
      include: {
        teacher: {
          select: { id: true, firstName: true, lastName: true, branchId: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return links.map((l) => ({
      id: l.teacher.id,
      firstName: l.teacher.firstName,
      lastName: l.teacher.lastName,
      branchId: l.teacher.branchId,
      assignedAt: l.createdAt,
    }));
  }

  // ------------------------------------------------------------- branch availability (implicit via Groups)

  async listBranches(courseId: string) {
    await this.findById(courseId);

    const grouped = await this.prisma.group.groupBy({
      by: ['branchId'],
      where: {
        isDeleted: false,
        isActive: true,
        courseTerm: { courseId, isDeleted: false },
      },
      _count: { _all: true },
    });

    if (grouped.length === 0) return [];

    const branches = await this.prisma.branch.findMany({
      where: { id: { in: grouped.map((g) => g.branchId) } },
      select: { id: true, name: true },
    });
    const nameById = new Map(branches.map((b) => [b.id, b.name]));

    return grouped.map((g) => ({
      branchId: g.branchId,
      branchName: nameById.get(g.branchId) ?? 'Unknown',
      activeGroupCount: g._count._all,
    }));
  }

  // ------------------------------------------------------------- course terms

  private assertValidDateRange(startDate?: string, endDate?: string) {
    if (startDate && endDate && new Date(endDate) <= new Date(startDate)) {
      throw new BadRequestException('endDate must be after startDate');
    }
  }

  async createTerm(courseId: string, dto: CreateCourseTermDto) {
    const course = await this.findById(courseId);
    if (!course.isActive) {
      throw new BadRequestException('Course is not active');
    }
    this.assertValidDateRange(dto.startDate, dto.endDate);

    return this.prisma.courseTerm.create({
      data: {
        courseId,
        name: dto.name,
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        isActive: dto.isActive ?? true,
      },
    });
  }

  async listTerms(courseId: string, query: PaginationQueryDto) {
    await this.findById(courseId);

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { courseId, isDeleted: false };

    const [data, total] = await Promise.all([
      this.prisma.courseTerm.findMany({
        where,
        orderBy: { startDate: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.courseTerm.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findTermById(courseId: string, termId: string) {
    await this.findById(courseId);

    const term = await this.prisma.courseTerm.findFirst({
      where: { id: termId, courseId, isDeleted: false },
    });
    if (!term) {
      throw new NotFoundException('Course term not found');
    }
    return term;
  }

  async updateTerm(courseId: string, termId: string, dto: UpdateCourseTermDto) {
    const term = await this.findTermById(courseId, termId);
    this.assertValidDateRange(
      dto.startDate ?? term.startDate.toISOString(),
      dto.endDate ?? term.endDate.toISOString(),
    );

    return this.prisma.courseTerm.update({
      where: { id: termId },
      data: {
        name: dto.name,
        startDate: dto.startDate ? new Date(dto.startDate) : undefined,
        endDate: dto.endDate ? new Date(dto.endDate) : undefined,
        isActive: dto.isActive,
      },
    });
  }

  async softDeleteTerm(courseId: string, termId: string) {
    await this.findTermById(courseId, termId);

    return this.prisma.courseTerm.update({
      where: { id: termId },
      data: { isDeleted: true, isActive: false },
    });
  }
}
