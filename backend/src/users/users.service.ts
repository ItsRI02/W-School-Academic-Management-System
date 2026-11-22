import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../prisma/prisma.service';
import { AuthUser } from '../auth/types/auth-user.type';
import { User, UserRole } from '../../generated/prisma/client';
import { assertBranchActive } from '../common/branch-scope.util';
import { rethrowAsConflict } from '../common/prisma-error.util';
import { PrismaClientLike } from '../common/teaching-assignment.util';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateOwnProfileDto } from './dto/update-own-profile.dto';
import { ChangeOwnPasswordDto } from './dto/change-own-password.dto';

// نفس عدد الجولات المستعمل في AuthService.DUMMY_HASH — لا نستورد من auth
// لتفادي اعتماد دائري بين UsersModule وAuthModule (AuthModule يستورد
// UsersModule أصلاً).
const BCRYPT_ROUNDS = 12;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: {
        email: email.toLowerCase().trim(),
        isDeleted: false,
      },
      include: {
        branch: true,
        // Only set for teacher accounts; login refuses a teacher account whose
        // Teacher record was deactivated or soft-deleted.
        teacher: { select: { id: true, isActive: true, isDeleted: true } },
      },
    });
  }

  async findById(id: string) {
    const user = await this.prisma.user.findUnique({
      where: {
        id,
        isDeleted: false,
      },
      include: {
        branch: true,
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    return user;
  }

  async updateLastLogin(id: string) {
    return this.prisma.user.update({
      where: { id },
      data: {
        lastLoginAt: new Date(),
      },
    });
  }

  async findAuthUserById(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        role: true,
        branchId: true,
        isActive: true,
        isDeleted: true,
        tokenVersion: true,
      },
    });
  }

  // ==========================================================
  // Admin management — SUPER_ADMIN only, scoped to role=ADMIN
  // ==========================================================

  private toUserResponse(user: User) {
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role,
      branchId: user.branchId,
      isActive: user.isActive,
      isDeleted: user.isDeleted,
      lastLoginAt: user.lastLoginAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }

  /** يبطل فوراً كل الجلسات الحالية لهذا المستخدم — نفس آلية AuthService.logoutAll،
   * مكرَّرة هنا عمداً بدل حقن AuthService (لتفادي اعتماد دائري بين الموديولين). */
  private async invalidateSessions(userId: string) {
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
    ]);
  }

  private async findAdminOrThrow(id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, role: UserRole.ADMIN, isDeleted: false },
    });
    if (!user) {
      throw new NotFoundException('Admin not found');
    }
    return user;
  }

  async createAdmin(dto: CreateAdminUserDto) {
    await assertBranchActive(this.prisma, dto.branchId);

    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);

    try {
      const created = await this.prisma.user.create({
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email.toLowerCase().trim(),
          passwordHash,
          role: UserRole.ADMIN,
          branchId: dto.branchId,
        },
      });
      return this.toUserResponse(created);
    } catch (error) {
      rethrowAsConflict(error, 'A user with this email already exists');
    }
  }

  async findAllAdmins(query: ListAdminUsersQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;
    const where = {
      role: UserRole.ADMIN,
      isDeleted: false,
      ...(query.branchId ? { branchId: query.branchId } : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.user.count({ where }),
    ]);

    return {
      data: data.map((u) => this.toUserResponse(u)),
      meta: { page, limit, total, pageCount: Math.ceil(total / limit) || 0 },
    };
  }

  async findAdminById(id: string) {
    return this.toUserResponse(await this.findAdminOrThrow(id));
  }

  async updateAdmin(id: string, dto: UpdateAdminUserDto) {
    await this.findAdminOrThrow(id);

    if (dto.branchId) {
      await assertBranchActive(this.prisma, dto.branchId);
    }

    try {
      const updated = await this.prisma.user.update({
        where: { id },
        data: {
          firstName: dto.firstName,
          lastName: dto.lastName,
          email: dto.email ? dto.email.toLowerCase().trim() : undefined,
          branchId: dto.branchId,
          isActive: dto.isActive,
        },
      });
      return this.toUserResponse(updated);
    } catch (error) {
      rethrowAsConflict(error, 'A user with this email already exists');
    }
  }

  async softDeleteAdmin(id: string, currentUser: AuthUser) {
    const admin = await this.findAdminOrThrow(id);

    // احتياط إضافي: لا يمكن أبداً لهذا المسار استهداف SUPER_ADMIN (مقيّد بـ
    // role=ADMIN أعلاه)، لكن نمنع أيضاً أي محاولة لحذف حساب المستخدم الحالي نفسه.
    if (admin.id === currentUser.userId) {
      throw new ForbiddenException('You cannot delete your own account');
    }

    const updated = await this.prisma.user.update({
      where: { id },
      data: { isDeleted: true, isActive: false },
    });
    await this.invalidateSessions(id);
    return this.toUserResponse(updated);
  }

  async resetAdminPassword(id: string, dto: ResetPasswordDto) {
    await this.findAdminOrThrow(id);

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash },
    });
    await this.invalidateSessions(id);

    return { success: true };
  }

  // ==========================================================
  // Self-service — any authenticated user, own record only
  // ==========================================================

  async updateOwnProfile(userId: string, dto: UpdateOwnProfileDto) {
    const updated = await this.prisma.user.update({
      where: { id: userId },
      data: {
        firstName: dto.firstName,
        lastName: dto.lastName,
      },
    });
    return this.toUserResponse(updated);
  }

  async changeOwnPassword(userId: string, dto: ChangeOwnPasswordDto) {
    const user = await this.prisma.user.findFirst({
      where: { id: userId, isDeleted: false },
    });
    if (!user) {
      throw new NotFoundException('User not found');
    }

    const matches = await bcrypt.compare(dto.currentPassword, user.passwordHash);
    if (!matches) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.user.update({
      where: { id: userId },
      data: { passwordHash },
    });
    // يشمل توكن الوصول الحالي لهذا الطلب نفسه — على العميل تسجيل الدخول من جديد بعدها.
    await this.invalidateSessions(userId);

    return { success: true };
  }

  // ==========================================================
  // Teacher accounts — a teacher's login is a row in this same User table
  // (User 1—1 Teacher). TeachersService decides *when* an account is created,
  // changed or retired; hashing, email normalisation and session invalidation
  // stay here, with every other account, so there is one place that knows how
  // a credential is stored.
  // ==========================================================

  /** `db` is the caller's transaction, so the account and its Teacher link commit together. */
  async createTeacherUser(
    db: PrismaClientLike,
    data: {
      firstName: string;
      lastName: string;
      email: string;
      password: string;
      role: UserRole;
      branchId: string;
    },
  ) {
    return db.user.create({
      data: {
        firstName: data.firstName,
        lastName: data.lastName,
        email: data.email.toLowerCase().trim(),
        passwordHash: await bcrypt.hash(data.password, BCRYPT_ROUNDS),
        role: data.role,
        branchId: data.branchId,
      },
    });
  }

  /** A new password signs the account out everywhere, like resetAdminPassword. */
  async updateTeacherUser(
    db: PrismaClientLike,
    userId: string,
    data: { email?: string; password?: string; role?: UserRole },
  ) {
    const passwordHash = data.password
      ? await bcrypt.hash(data.password, BCRYPT_ROUNDS)
      : undefined;

    await db.user.update({
      where: { id: userId },
      data: {
        email: data.email?.toLowerCase().trim(),
        role: data.role,
        passwordHash,
        ...(passwordHash ? { tokenVersion: { increment: 1 } } : {}),
      },
    });
    if (passwordHash) {
      await db.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
  }

  /** Soft-deletes an account and ends its sessions — what softDeleteAdmin does for an ADMIN. */
  async retireUser(userId: string) {
    await this.prisma.user.update({
      where: { id: userId },
      data: { isDeleted: true, isActive: false },
    });
    await this.invalidateSessions(userId);
  }
}
