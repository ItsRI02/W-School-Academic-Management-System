import { Controller, Get, Header } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { UserRole } from '../../generated/prisma/client';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { StudentSelfService } from './student-self.service';

@ApiTags('Student self-service')
@ApiBearerAuth('access-token')
@Roles(UserRole.STUDENT)
@Controller('students/me')
export class StudentSelfController {
  constructor(private readonly service: StudentSelfService) {}
  @Get() @Header('Cache-Control', 'no-store') profile(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.profile(user);
  }
  @Get('dashboard') @Header('Cache-Control', 'no-store') dashboard(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.dashboard(user);
  }
  @Get('courses') @Header('Cache-Control', 'no-store') courses(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.courses(user);
  }
  @Get('groups') @Header('Cache-Control', 'no-store') groups(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.groups(user);
  }
  @Get('teachers') @Header('Cache-Control', 'no-store') teachers(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.teachers(user);
  }
  @Get('schedule') @Header('Cache-Control', 'no-store') schedule(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.schedule(user);
  }
  @Get('attendance') @Header('Cache-Control', 'no-store') attendance(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.attendance(user);
  }
  @Get('card') @Header('Cache-Control', 'no-store') card(
    @CurrentUser() user: AuthUser,
  ) {
    return this.service.card(user);
  }
}
