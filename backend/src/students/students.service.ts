import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateStudentDto } from './dto/create-student.dto';
import { UpdateStudentDto } from './dto/update-student.dto';
import { ListStudentsQueryDto } from './dto/list-students-query.dto';

@Injectable()
export class StudentsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(createStudentDto: CreateStudentDto, branchId: string) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.findFirst({
        where: {
          id: branchId,
          isDeleted: false,
        },
      });

      if (!branch) {
        throw new BadRequestException('Branch not found');
      }

      if (!branch.isActive) {
        throw new BadRequestException('Branch is not active');
      }

      const updatedBranch = await tx.branch.update({
        where: {
          id: branch.id,
        },
        data: {
          studentSequence: {
            increment: 1,
          },
        },
        select: {
          code: true,
          studentSequence: true,
        },
      });

      // Only the sequence number is padded: STU_WAW_0001
      const studentCode = `STU_${updatedBranch.code}_${String(
        updatedBranch.studentSequence,
      ).padStart(4, '0')}`;

      return tx.student.create({
        data: {
          studentCode,
          branchId,

          firstName: createStudentDto.firstName,
          lastName: createStudentDto.lastName,
          dateOfBirth: new Date(createStudentDto.dateOfBirth),
          address: createStudentDto.address,

          studentPhone: createStudentDto.studentPhone,
          guardianPhone: createStudentDto.guardianPhone,
          medicalCondition: createStudentDto.medicalCondition,
          discoverySource: createStudentDto.discoverySource,
          educationLevel: createStudentDto.educationLevel,

          note: createStudentDto.note,
          frenchFirstName: createStudentDto.frenchFirstName,
          frenchLastName: createStudentDto.frenchLastName,
          hasKit: createStudentDto.hasKit,
          testAnglais: createStudentDto.testAnglais,
          carte: createStudentDto.carte,
        },
      });
    });
  }

  /**
   * Paginated, searchable, branch-scoped student list.
   *
   * This endpoint used to take no query parameters at all and return every
   * non-deleted student in one response — for SUPER_ADMIN, every student in every
   * branch (BUG-005). It was also the only list endpoint in the codebase without a
   * page limit, which is what pushed the admin UI into mirroring whole tables in the
   * browser. Search runs in the database so a client can find a student without
   * holding the entire list, and the { data, meta } envelope matches every other
   * list endpoint (both front ends already unwrap `data`).
   */
  async findAll(query: ListStudentsQueryDto, user: AuthUser) {
    const branchId =
      user.role === UserRole.SUPER_ADMIN ? query.branchId : user.branchId;

    if (user.role !== UserRole.SUPER_ADMIN && !branchId) {
      throw new ForbiddenException('Admin user is not assigned to a branch');
    }

    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const search = query.search?.trim();

    const where: Prisma.StudentWhereInput = {
      isDeleted: false,
      ...(branchId ? { branchId } : {}),
      ...(query.educationLevel
        ? { educationLevel: query.educationLevel }
        : {}),
      ...(search
        ? {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { studentCode: { contains: search, mode: 'insensitive' } },
              { studentPhone: { contains: search, mode: 'insensitive' } },
              { guardianPhone: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.student.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.student.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, userRole: UserRole, userBranchId?: string | null) {
    const student = await this.prisma.student.findFirst({
      where: {
        id,
        isDeleted: false,
      },
      include: {
        branch: true,
        guardians: {
          where: {
            isDeleted: false,
          },
          include: {
            guardian: true,
          },
        },
        enrollments: {
          where: {
            isDeleted: false,
          },
        },
      },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    if (userRole === UserRole.SUPER_ADMIN) {
      return student;
    }

    if (!userBranchId) {
      throw new ForbiddenException('Admin user is not assigned to a branch');
    }

    if (student.branchId !== userBranchId) {
      throw new ForbiddenException('You do not have access to this student');
    }

    return student;
  }

  async softDelete(
    id: string,
    userRole: UserRole,
    userBranchId?: string | null,
  ) {
    const student = await this.prisma.student.findFirst({
      where: {
        id,
        isDeleted: false,
      },
    });

    if (!student) {
      throw new NotFoundException('Student not found ');
    }

    if (userRole === UserRole.SUPER_ADMIN) {
      return this.prisma.student.update({
        where: { id },
        data: {
          isDeleted: true,
        },
      });
    }

    if (!userBranchId) {
      throw new ForbiddenException('Admin user is not assigned to a branch ');
    }

    if (student.branchId !== userBranchId) {
      throw new ForbiddenException('You do not have access to this student ');
    }

    return this.prisma.student.update({
      where: { id },
      data: {
        isDeleted: true,
      },
    });
  }

  async update(
    id: string,
    updateStudentDto: UpdateStudentDto,
    userRole: UserRole,
    userBranchId?: string | null,
  ) {
    const student = await this.prisma.student.findFirst({
      where: {
        id,
        isDeleted: false,
      },
    });

    if (!student) {
      throw new NotFoundException('Student not found');
    }

    if (userRole !== UserRole.SUPER_ADMIN) {
      if (!userBranchId) {
        throw new ForbiddenException('Admin user is not assigned to a branch');
      }

      if (student.branchId !== userBranchId) {
        throw new ForbiddenException('You do not have access to this student');
      }
    }

    return this.prisma.student.update({
      where: {
        id,
      },
      data: {
        ...(updateStudentDto.firstName !== undefined && {
          firstName: updateStudentDto.firstName,
        }),

        ...(updateStudentDto.lastName !== undefined && {
          lastName: updateStudentDto.lastName,
        }),

        ...(updateStudentDto.dateOfBirth !== undefined && {
          dateOfBirth: new Date(updateStudentDto.dateOfBirth),
        }),

        ...(updateStudentDto.address !== undefined && {
          address: updateStudentDto.address,
        }),

        ...(updateStudentDto.studentPhone !== undefined && {
          studentPhone: updateStudentDto.studentPhone,
        }),

        ...(updateStudentDto.guardianPhone !== undefined && {
          guardianPhone: updateStudentDto.guardianPhone,
        }),

        ...(updateStudentDto.medicalCondition !== undefined && {
          medicalCondition: updateStudentDto.medicalCondition,
        }),

        ...(updateStudentDto.discoverySource !== undefined && {
          discoverySource: updateStudentDto.discoverySource,
        }),

        ...(updateStudentDto.educationLevel !== undefined && {
          educationLevel: updateStudentDto.educationLevel,
        }),

        ...(updateStudentDto.note !== undefined && {
          note: updateStudentDto.note,
        }),

        ...(updateStudentDto.frenchFirstName !== undefined && {
          frenchFirstName: updateStudentDto.frenchFirstName,
        }),

        ...(updateStudentDto.frenchLastName !== undefined && {
          frenchLastName: updateStudentDto.frenchLastName,
        }),

        ...(updateStudentDto.hasKit !== undefined && {
          hasKit: updateStudentDto.hasKit,
        }),

        ...(updateStudentDto.testAnglais !== undefined && {
          testAnglais: updateStudentDto.testAnglais,
        }),

        ...(updateStudentDto.carte !== undefined && {
          carte: updateStudentDto.carte,
        }),
      },
    });
  }
}
