import {
  Body,
  Controller,
  Get,
  Patch,
  Header,
  Param,
  ParseUUIDPipe,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { STAFF_ROLES } from '../auth/roles.constants';
import { ManagementService } from './management.service';
@ApiTags('Academic management')
@ApiBearerAuth('access-token')
@Roles(...STAFF_ROLES)
@Controller('management')
export class ManagementController {
  constructor(private readonly management: ManagementService) {}
  @Get('students/:id')
  @Header('Cache-Control', 'no-store')
  student(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.management.student(user, id);
  }
  @Patch('students/:id')
  updateStudent(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
  ) {
    return this.management.updateStudent(user, id, body);
  }
  @Get('students/:id/groups')
  @Header('Cache-Control', 'no-store')
  groups(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query('search') search?: string,
    @Query('page') page?: string,
  ) {
    return this.management.groups(user, id, search, page);
  }
  @Get('teachers/:id')
  @Header('Cache-Control', 'no-store')
  teacher(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.management.teacher(user, id);
  }
}
