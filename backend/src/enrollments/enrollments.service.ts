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
import { withSerializableRetry } from '../common/transaction-retry.util';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { UpdateEnrollmentDto } from './dto/update-enrollment.dto';
import { ListEnrollmentsQueryDto } from './dto/list-enrollments-query.dto';

@Injectable()
export class EnrollmentsService {
  constructor(private readonly prisma: PrismaService) {}

  private async loadUsableGroup(groupId: string) {
    const group = await this.prisma.group.findFirst({
      where: { id: groupId, isDeleted: false },
      include: { courseTerm: { include: { course: true } } },
    });
    if (!group) {
      throw new NotFoundException('Group not found');
    }
    if (!group.isActive) {
      throw new BadRequestException('Group is not active');
    }
    if (group.courseTerm.isDeleted) {
      throw new BadRequestException('Course term is deleted');
    }
    if (group.courseTerm.course.isDeleted) {
      throw new BadRequestException('Course is deleted');
    }
    if (!group.courseTerm.course.isActive) {
      throw new BadRequestException('Course is not active');
    }
    return group;
  }

  async enroll(dto: CreateEnrollmentDto, user: AuthUser) {
    const student = await this.prisma.student.findFirst({
      where: { id: dto.studentId, isDeleted: false },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }

    const group = await this.loadUsableGroup(dto.groupId);
    assertBranchAccess(user, group.branchId);

    if (group.branchId !== student.branchId) {
      throw new BadRequestException(
        "The group's branch does not match the student's branch",
      );
    }

    const courseId = group.courseTerm.courseId;
    const courseTermId = group.courseTermId;

    const existingActive = await this.prisma.enrollment.findFirst({
      where: {
        studentId: student.id,
        courseId,
        status: 'ACTIVE',
        isDeleted: false,
      },
      include: { group: { select: { isDeleted: true } } },
    });

    // An ACTIVE enrollment whose Group has already been soft-deleted is stale:
    // the relationship is gone from the UI, yet the row still occupies the
    // student's single active slot for this course (the partial unique index).
    // Such an enrollment is cancelled — never deleted, its Attendance is
    // history — inside the transaction below, before the new ACTIVE row is
    // created. An existing enrollment in a live group still conflicts.
    const staleEnrollmentId =
      existingActive?.group?.isDeleted === true ? existingActive.id : null;

    if (existingActive && !staleEnrollmentId) {
      throw new ConflictException(
        'Student already has an active enrollment in this course',
      );
    }

    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          if (group.capacity != null) {
            const count = await tx.enrollment.count({
              where: { groupId: group.id, status: 'ACTIVE', isDeleted: false },
            });
            if (count >= group.capacity) {
              throw new ConflictException('Group is at full capacity');
            }
          }

          if (staleEnrollmentId) {
            // Re-checked inside the Serializable transaction: if the row is no
            // longer ACTIVE or its group was restored meanwhile, nothing is
            // updated and the create below hits the unique index -> 409.
            await tx.enrollment.updateMany({
              where: {
                id: staleEnrollmentId,
                status: 'ACTIVE',
                isDeleted: false,
                group: { isDeleted: true },
              },
              data: { status: 'CANCELLED' },
            });
          }

          try {
            return await tx.enrollment.create({
              data: {
                studentId: student.id,
                courseId,
                courseTermId,
                groupId: group.id,
                status: 'ACTIVE',
              },
            });
          } catch (error) {
            if (
              error instanceof Prisma.PrismaClientKnownRequestError &&
              error.code === 'P2002'
            ) {
              throw new ConflictException(
                'Student already has an active enrollment in this course',
              );
            }
            throw error;
          }
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async findAll(query: ListEnrollmentsQueryDto, user: AuthUser) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const branchFilter =
      user.role === UserRole.ADMIN
        ? { group: { branchId: user.branchId ?? '__none__' } }
        : query.branchId
          ? { group: { branchId: query.branchId } }
          : {};

    const where: Prisma.EnrollmentWhereInput = {
      isDeleted: false,
      ...(query.studentId ? { studentId: query.studentId } : {}),
      ...(query.courseId ? { courseId: query.courseId } : {}),
      ...(query.groupId ? { groupId: query.groupId } : {}),
      ...(query.status ? { status: query.status } : {}),
      ...branchFilter,
    };

    const [data, total] = await Promise.all([
      this.prisma.enrollment.findMany({
        where,
        orderBy: { enrolledAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.enrollment.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const enrollment = await this.prisma.enrollment.findFirst({
      where: { id, isDeleted: false },
      include: { group: true },
    });
    if (!enrollment) {
      throw new NotFoundException('Enrollment not found');
    }
    assertBranchAccess(user, enrollment.group.branchId);
    return enrollment;
  }

  async moveGroup(id: string, dto: UpdateEnrollmentDto, user: AuthUser) {
    const enrollment = await this.findById(id, user);
    if (enrollment.status !== 'ACTIVE') {
      throw new BadRequestException(
        'Only an active enrollment can be moved to another group',
      );
    }

    const newGroup = await this.loadUsableGroup(dto.groupId);
    assertBranchAccess(user, newGroup.branchId);

    if (newGroup.courseTermId !== enrollment.courseTermId) {
      throw new BadRequestException(
        'The new group must belong to the same course term. Cancel this enrollment and create a new one to change course.',
      );
    }
    if (newGroup.id === enrollment.groupId) {
      return enrollment;
    }

    return withSerializableRetry(() =>
      this.prisma.$transaction(
        async (tx) => {
          if (newGroup.capacity != null) {
            const count = await tx.enrollment.count({
              where: {
                groupId: newGroup.id,
                status: 'ACTIVE',
                isDeleted: false,
              },
            });
            if (count >= newGroup.capacity) {
              throw new ConflictException('Target group is at full capacity');
            }
          }

          return tx.enrollment.update({
            where: { id },
            data: { groupId: newGroup.id },
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  }

  async cancel(id: string, user: AuthUser) {
    const enrollment = await this.findById(id, user);
    if (enrollment.status === 'CANCELLED') {
      return enrollment;
    }

    return this.prisma.enrollment.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
  }
}
