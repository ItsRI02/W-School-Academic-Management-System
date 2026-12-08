import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';

import { UsersService } from '../../users/users.service';
import { UserRole } from '../../../generated/prisma/client';
import { AuthUser } from '../types/auth-user.type';
import { isTeacherRole } from '../roles.constants';

interface JwtPayload {
  sub: string;
  role: UserRole;
  tv: number;
  iat: number;
  exp: number;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly usersService: UsersService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.getOrThrow<string>('JWT_SECRET'),
      algorithms: ['HS256'], // pin it
      issuer: 'academy-api',
      audience: 'academy-admin',
    });
  }

  async validate(payload: JwtPayload): Promise<AuthUser> {
    const user = await this.usersService.findAuthUserById(payload.sub);
    if (!user || user.isDeleted || !user.isActive) {
      throw new UnauthorizedException();
    }

    if (
      user.role !== UserRole.SUPER_ADMIN &&
      (!user.branchId || !user.branch?.isActive || user.branch.isDeleted)
    ) {
      throw new UnauthorizedException();
    }

    if (user.tokenVersion !== payload.tv || user.role !== payload.role) {
      throw new UnauthorizedException();
    }
    if (
      user.accountActivation?.mustChangePassword &&
      user.accountActivation.expiresAt <= new Date()
    )
      throw new UnauthorizedException();
    if (
      user.role === UserRole.STUDENT &&
      (!user.student ||
        user.student.isDeleted ||
        user.student.branchId !== user.branchId ||
        !user.branch?.isActive ||
        user.branch.isDeleted)
    )
      throw new UnauthorizedException();
    if (
      isTeacherRole(user.role) &&
      (!user.teacher?.isActive ||
        user.teacher.isDeleted ||
        user.teacher.branchId !== user.branchId ||
        !user.branch?.isActive ||
        user.branch.isDeleted)
    )
      throw new UnauthorizedException();
    return {
      ...(user.accountActivation?.mustChangePassword
        ? { mustChangePassword: true }
        : {}),
      userId: user.id,
      email: user.email,
      role: user.role,
      branchId: user.branchId,
    };
  }
}
