import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { Prisma, UserRole } from '../../generated/prisma/client';
import {
  assertBranchAccess,
  assertBranchActive,
  resolveBranchId,
} from '../common/branch-scope.util';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { academyNow } from '../common/academy-time.util';
import { teacherScoreRange } from '../common/business-rules.util';
import { UsersService } from '../users/users.service';
import { CreateTeacherDto } from './dto/create-teacher.dto';
import { UpdateTeacherDto } from './dto/update-teacher.dto';
import { ListTeachersQueryDto } from './dto/list-teachers-query.dto';
import { UpdateTeacherAccountDto } from './dto/update-teacher-account.dto';
import { CreateTeacherAccountDto } from './dto/create-teacher-account.dto';

@Injectable()
export class TeachersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
  ) {}

  async create(dto: CreateTeacherDto, user: AuthUser) {
    const branchId = resolveBranchId(user, dto.branchId);
    await assertBranchActive(this.prisma, branchId);

    // Same atomicity rule as GroupsService.create (BUG-008): a rejected subject must
    // not leave behind a teacher the caller was told had failed to be created.
    return this.prisma.$transaction(async (tx) => {
      const teacher = await tx.teacher.create({
        data: {
          branchId,
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: dto.phone,
          email: dto.email,
          isActive: dto.isActive ?? true,
        },
      });

      if (dto.subjectIds) {
        await this.syncSubjects(tx, teacher.id, dto.subjectIds);
      }

      return teacher;
    });
  }

  /**
   * Validates each subject exists/active, then replaces the teacher's full subject set.
   *
   * Runs entirely inside the caller's transaction: reading the current set outside it
   * meant two concurrent saves of the same teacher could both compute the same "to
   * add" list and collide on TeacherSubject's composite primary key, handing the loser
   * a raw P2002/500 (P2-007). skipDuplicates makes the insert idempotent, and
   * deleteMany already is, so identical concurrent saves converge on the same state.
   */
  private async syncSubjects(
    tx: Prisma.TransactionClient,
    teacherId: string,
    subjectIds: string[],
  ) {
    const uniqueIds = Array.from(new Set(subjectIds));

    if (uniqueIds.length > 0) {
      const subjects = await tx.subject.findMany({
        where: { id: { in: uniqueIds }, isDeleted: false },
      });
      const foundIds = new Set(subjects.map((s) => s.id));
      const missing = uniqueIds.filter((id) => !foundIds.has(id));
      if (missing.length > 0) {
        throw new NotFoundException(`Subject not found: ${missing.join(', ')}`);
      }
      const inactive = subjects.filter((s) => !s.isActive);
      if (inactive.length > 0) {
        throw new BadRequestException(
          `Subject is not active: ${inactive.map((s) => s.name).join(', ')}`,
        );
      }
    }

    const existing = await tx.teacherSubject.findMany({
      where: { teacherId },
      select: { subjectId: true },
    });
    const existingIds = new Set(existing.map((e) => e.subjectId));
    const nextIds = new Set(uniqueIds);

    const toRemove = [...existingIds].filter((id) => !nextIds.has(id));
    const toAdd = [...nextIds].filter((id) => !existingIds.has(id));

    if (toRemove.length > 0) {
      await tx.teacherSubject.deleteMany({
        where: { teacherId, subjectId: { in: toRemove } },
      });
    }
    if (toAdd.length > 0) {
      await tx.teacherSubject.createMany({
        data: toAdd.map((subjectId) => ({ teacherId, subjectId })),
        skipDuplicates: true,
      });
    }
  }

  async findAll(query: ListTeachersQueryDto, user: AuthUser) {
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

    const [rows, total] = await Promise.all([
      this.prisma.teacher.findMany({
        where,
        // Each row carries its own registered subjects (TeacherSubject) so the
        // teacher list can show them without one GET /teachers/:id/subjects
        // call per teacher. Unrelated to TeachingAssignment (teacher+subject
        // inside a specific group), which stays the source for group work.
        include: {
          subjects: {
            where: { subject: { isDeleted: false } },
            select: { subjectId: true },
            orderBy: { subject: { name: 'asc' } },
          },
        },
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.teacher.count({ where }),
    ]);

    const data = rows.map(({ subjects, ...teacher }) => ({
      ...teacher,
      subjectIds: (subjects ?? []).map((link) => link.subjectId),
      // Lets the teacher list offer "create account" vs "manage account" without
      // one GET /teachers/:id/account call per teacher.
      hasAccount: !!teacher.userId,
    }));

    return {
      data,
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findById(id: string, user: AuthUser) {
    const teacher = await this.prisma.teacher.findFirst({
      where: { id, isDeleted: false },
    });
    if (!teacher) {
      throw new NotFoundException('Teacher not found');
    }
    assertBranchAccess(user, teacher.branchId);
    return teacher;
  }

  async update(id: string, dto: UpdateTeacherDto, user: AuthUser) {
    await this.findById(id, user);
    if (
      dto.dateOfBirth &&
      dto.dateOfBirth > academyNow().date.toISOString().slice(0, 10)
    ) {
      throw new BadRequestException('Date of birth cannot be in the future.');
    }

    return this.prisma.$transaction(async (tx) => {
      const teacher = await tx.teacher.update({
        where: { id },
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          phone: dto.phone,
          email: dto.email,
          isActive: dto.isActive,
          dateOfBirth:
            dto.dateOfBirth === undefined
              ? undefined
              : dto.dateOfBirth === null
                ? null
                : new Date(dto.dateOfBirth + 'T00:00:00.000Z'),
          address: dto.address,
          teachingExperience: dto.teachingExperience,
        },
      });

      if (dto.subjectIds) {
        await this.syncSubjects(tx, id, dto.subjectIds);
      }

      return teacher;
    });
  }

  async listSubjects(id: string, user: AuthUser) {
    await this.findById(id, user);

    const links = await this.prisma.teacherSubject.findMany({
      where: { teacherId: id, subject: { isDeleted: false } },
      include: { subject: { select: { id: true, name: true } } },
      orderBy: { subject: { name: 'asc' } },
    });

    return links.map((l) => ({ id: l.subject.id, name: l.subject.name }));
  }

  async softDelete(id: string, user: AuthUser) {
    const teacher = await this.findById(id, user);

    const deleted = await this.prisma.teacher.update({
      where: { id },
      data: { isDeleted: true, isActive: false },
    });

    // A deleted teacher's login account goes with them: JwtStrategy rejects a
    // deleted user on the very next request, so no session outlives the teacher.
    if (teacher.userId) {
      await this.usersService.retireUser(teacher.userId);
    }

    return deleted;
  }

  async listCourses(id: string, user: AuthUser) {
    await this.findById(id, user);

    const links = await this.prisma.courseTeacher.findMany({
      where: { teacherId: id, course: { isDeleted: false } },
      include: { course: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    });

    return links.map((l) => ({
      id: l.course.id,
      name: l.course.name,
      assignedAt: l.createdAt,
    }));
  }

  async assignCourse(id: string, courseId: string, user: AuthUser) {
    const teacher = await this.findById(id, user);
    if (!teacher.isActive) {
      throw new NotFoundException('Teacher is not active');
    }

    const course = await this.prisma.course.findFirst({
      where: { id: courseId, isDeleted: false },
    });
    if (!course) {
      throw new NotFoundException('Course not found');
    }

    try {
      await this.prisma.courseTeacher.create({
        data: { courseId, teacherId: id },
      });
    } catch (error) {
      rethrowAsConflict(
        error,
        'This teacher is already rostered on this course',
      );
    }

    return this.listCourses(id, user);
  }

  async unassignCourse(id: string, courseId: string, user: AuthUser) {
    await this.findById(id, user);

    const link = await this.prisma.courseTeacher.findUnique({
      where: { courseId_teacherId: { courseId, teacherId: id } },
    });
    if (!link) {
      throw new NotFoundException(
        'This teacher is not rostered on this course',
      );
    }

    await this.prisma.courseTeacher.delete({
      where: { courseId_teacherId: { courseId, teacherId: id } },
    });
    return this.listCourses(id, user);
  }

  // ==========================================================
  // Account, rank, score — SUPER_ADMIN only (enforced by @Roles on the routes)
  // ==========================================================

  async getAccount(id: string, user: AuthUser) {
    await this.findById(id, user);

    const teacher = await this.prisma.teacher.findUniqueOrThrow({
      where: { id },
      include: {
        rank: { select: { id: true, name: true } },
        // Explicit select: passwordHash and tokenVersion never leave the database.
        user: { select: { email: true, role: true, lastLoginAt: true } },
      },
    });

    return {
      teacherId: teacher.id,
      firstName: teacher.firstName,
      lastName: teacher.lastName,
      branchId: teacher.branchId,
      hasAccount: !!teacher.user,
      email: teacher.user?.email ?? null,
      role: teacher.user?.role ?? null,
      lastLoginAt: teacher.user?.lastLoginAt ?? null,
      rank: teacher.rank,
      score: teacher.score,
      // The currently configured range, so the admin form never hard-codes it.
      scoreRange: teacherScoreRange(),
    };
  }

  /**
   * Creates the login account of a teacher who has none — and only then. Unlike
   * updateAccount, which edits an existing account in place, this refuses a teacher
   * who already has one, so a "create account" form opened on stale data can never
   * overwrite the email or password of a working account.
   */
  async createAccount(
    id: string,
    dto: CreateTeacherAccountDto,
    user: AuthUser,
  ) {
    const teacher = await this.findById(id, user);
    if (teacher.userId) {
      throw new ConflictException('This teacher already has an account');
    }
    return this.updateAccount(id, dto, user);
  }

  /**
   * Sets a teacher's login email / password / role, and their rank and score.
   *
   * The account is a row in the existing User table (User 1—1 Teacher) — there is no
   * second credential store, and hashing / session invalidation are UsersService's.
   * It is created on the first call that supplies both an email and a password, and
   * updated in place afterwards.
   */
  async updateAccount(
    id: string,
    dto: UpdateTeacherAccountDto,
    user: AuthUser,
  ) {
    const teacher = await this.findById(id, user);

    if (dto.rankId) {
      const rank = await this.prisma.teacherRank.findUnique({
        where: { id: dto.rankId },
      });
      if (!rank) {
        throw new BadRequestException('Rank not found');
      }
      if (!rank.isActive) {
        throw new BadRequestException('Rank is not active');
      }
    }

    if (dto.score !== undefined && dto.score !== null) {
      const { min, max } = teacherScoreRange();
      if (dto.score < min || dto.score > max) {
        throw new BadRequestException(
          `score must be between ${min} and ${max}`,
        );
      }
    }

    const touchesAccount =
      dto.email !== undefined ||
      dto.password !== undefined ||
      dto.role !== undefined;
    if (touchesAccount && !teacher.userId && (!dto.email || !dto.password)) {
      throw new BadRequestException(
        'This teacher has no account yet — email and password are both required to create it',
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        let userId = teacher.userId;

        if (touchesAccount && !userId) {
          const created = await this.usersService.createTeacherUser(tx, {
            firstName: teacher.firstName,
            lastName: teacher.lastName,
            email: dto.email!,
            password: dto.password!,
            role: dto.role ?? UserRole.TEACHER,
            branchId: teacher.branchId,
          });
          userId = created.id;

          // `teacher` was read before this transaction. Claiming the link only while it
          // is still empty means two concurrent "create account" requests cannot each
          // leave a User behind: the loser matches no row and its User is rolled back.
          const claimed = await tx.teacher.updateMany({
            where: { id, userId: null },
            data: { userId },
          });
          if (claimed.count !== 1) {
            throw new ConflictException('This teacher already has an account');
          }
        } else if (touchesAccount && userId) {
          await this.usersService.updateTeacherUser(tx, userId, {
            // An explicit null means "not sent": neither column is nullable.
            email: dto.email ?? undefined,
            password: dto.password ?? undefined,
            role: dto.role ?? undefined,
          });
        }

        await tx.teacher.update({
          where: { id },
          data: { userId, rankId: dto.rankId, score: dto.score },
        });
      });
    } catch (error) {
      rethrowAsConflict(error, 'A user with this email already exists');
    }

    return this.getAccount(id, user);
  }
}
