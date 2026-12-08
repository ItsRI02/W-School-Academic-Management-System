import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';

import { createHash, randomBytes } from 'crypto';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from '../users/users.service';
import { LoginDto } from './dto/dto.login';
import { Prisma, UserRole } from '../../generated/prisma/client';
import { isTeacherRole } from './roles.constants';

const ACCESS_TTL = '15m';
// Rolling inactivity window: every successful /auth/refresh resets this
// token's expiresAt to "now + REFRESH_TTL_MS" (see refresh() below), so a
// user who keeps interacting at least once per window never gets logged
// out, while one who stops is logged out ~this long after their last
// activity. Exported so the refresh cookie's maxAge (auth.controller.ts)
// stays in lockstep instead of duplicating the literal.
export const REFRESH_TTL_MS = 6 * 60 * 60 * 1000;

const DUMMY_HASH = bcrypt.hashSync('invalid-password-placeholder', 12);

type ClientMeta = { ip?: string; userAgent?: string };

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly jwtService: JwtService,
  ) {}

  private sha256(value: string) {
    return createHash('sha256').update(value).digest('hex');
  }

  private signAccessToken(user: {
    id: string;
    role: UserRole;
    tokenVersion: number;
  }) {
    return this.jwtService.signAsync(
      { sub: user.id, role: user.role, tv: user.tokenVersion },
      {
        expiresIn: ACCESS_TTL,
        issuer: 'academy-api',
        audience: 'academy-admin',
      },
    );
  }

  private async revokeFamily(familyId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  async login(dto: LoginDto, meta: ClientMeta) {
    const email = dto.email.toLowerCase().trim();
    const user = await this.usersService.findByEmail(email);

    const usable = user && !user.isDeleted && user.isActive;

    // ننفّذ bcrypt دائماً — وإلا فرق التوقيت يكشف البُرد المسجّلة
    const passwordMatches = await bcrypt.compare(
      dto.password,
      usable ? user.passwordHash : DUMMY_HASH,
    );

    if (!usable || !passwordMatches) {
      throw new UnauthorizedException('Invalid credentials');
    }

    // بيانات الدخول صحيحة هنا — لذا الفرع غير النشط يُبلَّغ برسالة مستقلة
    // (403) بدل الرسالة العامة لبيانات الدخول الخاطئة (401)، حتى لا يُضلَّل
    // مدير فرعه معطَّل بأن كلمة سره خاطئة.
    // كل الأدوار عدا SUPER_ADMIN مرتبطة بفرع واحد (ADMIN وحسابات الأساتذة).
    if (
      user.role !== UserRole.SUPER_ADMIN &&
      (!user.branch || !user.branch.isActive || user.branch.isDeleted)
    ) {
      throw new ForbiddenException('Branch is inactive');
    }

    if (
      isTeacherRole(user.role) &&
      (!user.teacher || user.teacher.isDeleted || !user.teacher.isActive)
    ) {
      throw new ForbiddenException('Teacher account is inactive');
    }

    if (
      user.role === UserRole.STUDENT &&
      (!user.student ||
        user.student.isDeleted ||
        user.student.branchId !== user.branchId)
    ) {
      throw new ForbiddenException('Student account is inactive');
    }
    if (isTeacherRole(user.role) && user.teacher?.branchId !== user.branchId)
      throw new ForbiddenException('Teacher account is inactive');
    if (
      user.accountActivation?.mustChangePassword &&
      user.accountActivation.expiresAt <= new Date()
    ) {
      throw new ForbiddenException(
        'Temporary password expired. Contact administration.',
      );
    }
    const familyId = randomBytes(16).toString('hex');
    const refreshToken = user.accountActivation
      ? await this.prisma.$transaction(async (tx) => {
          const current = await tx.user.updateMany({
            where: {
              id: user.id,
              tokenVersion: user.tokenVersion,
              passwordHash: user.passwordHash,
              isActive: true,
              isDeleted: false,
            },
            data: { tokenVersion: { increment: 0 } },
          });
          if (!current.count)
            throw new UnauthorizedException(
              'Credentials changed. Sign in again.',
            );
          return this.issueRefreshToken(user.id, familyId, meta, tx);
        })
      : await this.issueRefreshToken(user.id, familyId, meta);

    void this.usersService.updateLastLogin(user.id).catch(() => undefined);

    return {
      accessToken: await this.signAccessToken(user),
      refreshToken,
      user: this.toPublicUser(user),
    };
  }

  private async issueRefreshToken(
    userId: string,
    familyId: string,
    meta: ClientMeta,
    db: Prisma.TransactionClient = this.prisma,
  ) {
    const raw = randomBytes(48).toString('base64url');
    await db.refreshToken.create({
      data: {
        userId,
        familyId,
        tokenHash: this.sha256(raw),
        expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
        ip: meta.ip,
        userAgent: meta.userAgent?.slice(0, 255),
      },
    });
    return raw;
  }

  // -------------------------------------------------------------- refresh
  async refresh(rawToken: string | undefined, meta: ClientMeta) {
    if (!rawToken) throw new UnauthorizedException();

    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.sha256(rawToken) },
      include: {
        user: {
          include: {
            branch: true,
            accountActivation: true,
            student: true,
            teacher: true,
          },
        },
      },
    });

    if (!stored) throw new UnauthorizedException();

    // توكن ملغى يعود للظهور = نسخة مسروقة تُستعمل بالتوازي.
    // نُسقط السلسلة كاملة، فيُطرد الطرفان ويُجبر المستخدم على تسجيل دخول جديد.
    if (stored.revokedAt) {
      await this.revokeFamily(stored.familyId);
      throw new UnauthorizedException();
    }

    if (stored.expiresAt <= new Date()) throw new UnauthorizedException();

    const user = stored.user;
    if (user.isDeleted || !user.isActive) {
      await this.revokeFamily(stored.familyId);
      throw new UnauthorizedException();
    }

    if (
      (user.role !== UserRole.SUPER_ADMIN &&
        (!user.branchId || !user.branch?.isActive || user.branch.isDeleted)) ||
      (user.accountActivation?.mustChangePassword &&
        user.accountActivation.expiresAt <= new Date()) ||
      (user.role === UserRole.STUDENT &&
        (!user.student ||
          user.student.isDeleted ||
          user.student.branchId !== user.branchId ||
          !user.branch?.isActive ||
          user.branch.isDeleted)) ||
      (isTeacherRole(user.role) &&
        (!user.teacher?.isActive ||
          user.teacher.isDeleted ||
          user.teacher.branchId !== user.branchId ||
          !user.branch?.isActive ||
          user.branch.isDeleted))
    ) {
      await this.revokeFamily(stored.familyId);
      throw new UnauthorizedException();
    }
    // التدوير داخل معاملة: updateMany مع revokedAt: null يجعل
    // العملية ذرّية، فطلبان متزامنان لا يُصدران توكنين
    const rotated = await this.prisma.$transaction(async (tx) => {
      // Serialize rotation against activation password changes and credential reissue.
      if (user.accountActivation) {
        const current = await tx.user.updateMany({
          where: {
            id: user.id,
            tokenVersion: user.tokenVersion,
            isActive: true,
            isDeleted: false,
          },
          data: { tokenVersion: { increment: 0 } },
        });
        if (!current.count) return null;
      }
      const claimed = await tx.refreshToken.updateMany({
        where: { id: stored.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (claimed.count === 0) return null;

      const raw = randomBytes(48).toString('base64url');
      await tx.refreshToken.create({
        data: {
          userId: user.id,
          familyId: stored.familyId,
          tokenHash: this.sha256(raw),
          expiresAt: new Date(Date.now() + REFRESH_TTL_MS),
          ip: meta.ip,
          userAgent: meta.userAgent?.slice(0, 255),
        },
      });
      return raw;
    });

    if (!rotated) {
      // A simultaneous rotation lost the single-use claim. Revoke the family
      // after the competing transaction has committed, including its new token.
      await this.revokeFamily(stored.familyId);
      throw new UnauthorizedException();
    }

    return {
      accessToken: await this.signAccessToken(user),
      refreshToken: rotated,
      user: this.toPublicUser(user),
    };
  }

  // --------------------------------------------------------------- logout
  async logout(rawToken: string | undefined) {
    if (!rawToken) return;
    const stored = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: this.sha256(rawToken) },
      select: { familyId: true },
    });
    if (stored) await this.revokeFamily(stored.familyId);
  }

  /** خروج من كل الأجهزة: يُبطل كل الـ access tokens فوراً عبر tokenVersion */
  async logoutAll(userId: string) {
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

  private toPublicUser(user: any) {
    return {
      id: user.id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      role: user.role,
      branchId: user.branchId,
      ...(user.accountActivation?.mustChangePassword
        ? { mustChangePassword: true }
        : {}),
      branch: user.branch
        ? { id: user.branch.id, name: user.branch.name }
        : null,
    };
  }
}
