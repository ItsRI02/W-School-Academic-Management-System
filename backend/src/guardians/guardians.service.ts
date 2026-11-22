import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { UserRole } from '../../generated/prisma/client';
import { assertBranchAccess } from '../common/branch-scope.util';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { CreateGuardianDto } from './dto/create-guardian.dto';
import { UpdateGuardianDto } from './dto/update-guardian.dto';
import { LinkGuardianDto } from './dto/link-guardian.dto';

@Injectable()
export class GuardiansService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateGuardianDto) {
    return this.prisma.guardian.create({
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        email: dto.email,
      },
    });
  }

  /**
   * A Guardian carries no branchId of its own — it is reachable from a branch
   * only through StudentGuardian -> Student.branchId, which is the same
   * ownership source listStudents already uses. This is the Prisma filter for
   * "guardians of students in this branch".
   */
  private branchScopeFilter(user: AuthUser) {
    if (user.role === UserRole.SUPER_ADMIN) return {};

    if (!user.branchId) {
      throw new ForbiddenException('Admin user is not assigned to a branch');
    }

    return {
      students: {
        some: {
          isDeleted: false,
          student: { isDeleted: false, branchId: user.branchId },
        },
      },
    };
  }

  /**
   * Existence check only, with no branch rule — for the link/unlink paths,
   * whose branch safety comes from loadStudentInScope on the student side.
   * A guardian is legitimately reachable across branches there: the same
   * parent can have children in two branches, and a freshly created guardian
   * has no links yet at the moment it is first linked.
   */
  private async loadGuardianOrThrow(id: string) {
    const guardian = await this.prisma.guardian.findFirst({
      where: { id, isDeleted: false },
    });
    if (!guardian) {
      throw new NotFoundException('Guardian not found');
    }
    return guardian;
  }

  async findAll(query: PaginationQueryDto, user: AuthUser) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = { isDeleted: false, ...this.branchScopeFilter(user) };

    const [data, total] = await Promise.all([
      this.prisma.guardian.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.guardian.count({ where }),
    ]);

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const guardian = await this.loadGuardianOrThrow(id);
    await this.assertGuardianInScope(id, user);
    return guardian;
  }

  /** Throws unless the caller is SUPER_ADMIN or the guardian is linked to a student in their branch. */
  private async assertGuardianInScope(guardianId: string, user: AuthUser) {
    if (user.role === UserRole.SUPER_ADMIN) return;

    if (!user.branchId) {
      throw new ForbiddenException('Admin user is not assigned to a branch');
    }

    const link = await this.prisma.studentGuardian.findFirst({
      where: {
        guardianId,
        isDeleted: false,
        student: { isDeleted: false, branchId: user.branchId },
      },
      select: { guardianId: true },
    });

    if (!link) {
      throw new ForbiddenException(
        "You do not have access to this branch's resources",
      );
    }
  }

  async update(id: string, dto: UpdateGuardianDto, user: AuthUser) {
    await this.findById(id, user);

    return this.prisma.guardian.update({
      where: { id },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
        phone: dto.phone,
        email: dto.email,
      },
    });
  }

  async softDelete(id: string, user: AuthUser) {
    await this.findById(id, user);

    return this.prisma.guardian.update({
      where: { id },
      data: { isDeleted: true },
    });
  }

  private async loadStudentInScope(studentId: string, user: AuthUser) {
    const student = await this.prisma.student.findFirst({
      where: { id: studentId, isDeleted: false },
    });
    if (!student) {
      throw new NotFoundException('Student not found');
    }
    assertBranchAccess(user, student.branchId);
    return student;
  }

  async link(
    guardianId: string,
    studentId: string,
    dto: LinkGuardianDto,
    user: AuthUser,
  ) {
    // Deliberately unscoped: the guardian may be brand new (no links yet, so no
    // branch yet) or already shared with a sibling in another branch. The
    // branch rule for this operation is enforced on the student side below.
    await this.loadGuardianOrThrow(guardianId);
    await this.loadStudentInScope(studentId, user);

    const existing = await this.prisma.studentGuardian.findUnique({
      where: { studentId_guardianId: { studentId, guardianId } },
    });

    if (existing && !existing.isDeleted) {
      throw new ConflictException(
        'This guardian is already linked to this student',
      );
    }

    if (existing) {
      await this.prisma.studentGuardian.update({
        where: { studentId_guardianId: { studentId, guardianId } },
        data: {
          isDeleted: false,
          relationship: dto.relationship,
          isPrimary: dto.isPrimary ?? false,
        },
      });
    } else {
      await this.prisma.studentGuardian.create({
        data: {
          studentId,
          guardianId,
          relationship: dto.relationship,
          isPrimary: dto.isPrimary ?? false,
        },
      });
    }

    return this.listStudents(guardianId, user);
  }

  async unlink(guardianId: string, studentId: string, user: AuthUser) {
    // Unscoped for the same reason as link(), and additionally because
    // removing the last link would otherwise make the guardian unreachable
    // to the very caller who just unlinked it.
    await this.loadGuardianOrThrow(guardianId);
    await this.loadStudentInScope(studentId, user);

    const existing = await this.prisma.studentGuardian.findUnique({
      where: { studentId_guardianId: { studentId, guardianId } },
    });
    if (!existing || existing.isDeleted) {
      throw new NotFoundException(
        'This guardian is not linked to this student',
      );
    }

    await this.prisma.studentGuardian.update({
      where: { studentId_guardianId: { studentId, guardianId } },
      data: { isDeleted: true },
    });

    return this.listStudents(guardianId, user);
  }

  async listStudents(guardianId: string, user: AuthUser) {
    // Unscoped existence check: the result set below is already branch-filtered,
    // so an out-of-branch guardian yields an empty list rather than any PII.
    // Keeping it unscoped also lets link()/unlink() return this list after the
    // caller has just removed their own last link to the guardian.
    await this.loadGuardianOrThrow(guardianId);

    const branchFilter =
      user.role === UserRole.ADMIN
        ? { branchId: user.branchId ?? '__none__' }
        : {};

    const links = await this.prisma.studentGuardian.findMany({
      where: {
        guardianId,
        isDeleted: false,
        student: { isDeleted: false, ...branchFilter },
      },
      include: {
        student: {
          select: {
            id: true,
            studentCode: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    return links.map((l) => ({
      studentId: l.student.id,
      studentCode: l.student.studentCode,
      firstName: l.student.firstName,
      lastName: l.student.lastName,
      relationship: l.relationship,
      isPrimary: l.isPrimary,
    }));
  }

  async listGuardiansForStudent(studentId: string, user: AuthUser) {
    await this.loadStudentInScope(studentId, user);

    const links = await this.prisma.studentGuardian.findMany({
      where: { studentId, isDeleted: false, guardian: { isDeleted: false } },
      include: { guardian: true },
    });

    return links.map((l) => ({
      guardianId: l.guardian.id,
      firstName: l.guardian.firstName,
      lastName: l.guardian.lastName,
      phone: l.guardian.phone,
      email: l.guardian.email,
      relationship: l.relationship,
      isPrimary: l.isPrimary,
    }));
  }
}
