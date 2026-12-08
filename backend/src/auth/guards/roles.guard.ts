import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { UserRole } from '../../../generated/prisma/client';

import { IS_PUBLIC_KEY } from '../decorators/public.decorator';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { STAFF_ROLES } from '../roles.constants';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];

    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) {
      return true;
    }

    const declaredRoles = this.reflector.getAllAndOverride<UserRole[]>(
      ROLES_KEY,
      targets,
    );

    // A route that declares no roles is a back-office route: most controllers
    // were written when ADMIN and SUPER_ADMIN were the only roles and protect
    // themselves per branch, not per role. Defaulting to staff keeps teacher
    // accounts out of every such route — existing and future — unless a route
    // opts in explicitly with @Roles().
    const requiredRoles =
      declaredRoles && declaredRoles.length > 0 ? declaredRoles : STAFF_ROLES;

    const request = context.switchToHttp().getRequest();

    const user = request.user;

    if (!user) {
      return false;
    }

    if (
      user.mustChangePassword &&
      !this.reflector.getAllAndOverride<boolean>(
        'allowTemporaryPassword',
        targets,
      )
    )
      return false;
    return requiredRoles.includes(user.role);
  }
}
