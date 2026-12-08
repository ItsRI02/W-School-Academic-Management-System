import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  StreamableFile,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { STAFF_ROLES } from '../auth/roles.constants';
import { registrationConfig } from './registration.config';
import { ReviewService } from './review.service';
@ApiTags('Registration review')
@ApiBearerAuth('access-token')
@Roles(...STAFF_ROLES)
@Controller('registration')
export class ReviewController {
  constructor(private readonly review: ReviewService) {}
  @Get('requests')
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('applicantRole') applicantRole?: string,
  ) {
    return this.review.list(user, status, page, applicantRole);
  }
  @Get('requests/:id')
  @Header('Cache-Control', 'no-store')
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.review.detail(user, id);
  }
  @Get('requests/:id/cv')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async cv(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return new StreamableFile(await this.review.cv(user, id), {
      type: 'application/pdf',
      disposition: 'attachment; filename="teacher-cv.pdf"',
    });
  }
  @Post('requests/:id/approve')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.review.approve(user, id, registrationConfig(req));
  }
  @Post('requests/:id/deny')
  deny(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.review.deny(user, id, body, registrationConfig(req));
  }
  @Get('existing-students')
  @Header('Cache-Control', 'no-store')
  existing(
    @CurrentUser() user: AuthUser,
    @Query('search') search?: string,
    @Query('page') page?: string,
  ) {
    return this.review.existingStudents(user, search, page);
  }
  @Post('students/:id/activate-account')
  @Throttle({ default: { limit: 10, ttl: 60000 } })
  activate(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ) {
    return this.review.activateStudent(user, id, body, registrationConfig(req));
  }
  @Post('accounts/:id/reissue')
  @Throttle({ default: { limit: 5, ttl: 60000 } })
  reissue(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Req() req: Request,
  ) {
    return this.review.reissue(user, id, registrationConfig(req));
  }
}
