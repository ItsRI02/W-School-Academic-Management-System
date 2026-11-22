import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { CourseSessionsService } from './course-sessions.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateCourseSessionDto } from './dto/create-course-session.dto';
import { UpdateCourseSessionDto } from './dto/update-course-session.dto';
import { ListCourseSessionsQueryDto } from './dto/list-course-sessions-query.dto';
import { CourseSessionResponseDto } from './dto/course-session-response.dto';
import { CourseSessionListResponseDto } from './dto/course-session-list-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Course Sessions')
@ApiBearerAuth('access-token')
@Controller('course-sessions')
export class CourseSessionsController {
  constructor(private readonly courseSessionsService: CourseSessionsService) {}

  @Post()
  @ApiOperation({
    summary: 'Schedule an actual dated class occurrence',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it, subject to branch ' +
      'isolation. Distinct from /schedules (the recurring weekly pattern) — this is one specific, dated ' +
      'occurrence with a real room and time. The group, course, and teacher are all derived from ' +
      'teachingAssignmentId. Rejects a soft-deleted/inactive group, course, teacher, or room, and rejects ' +
      'an overlapping time on the same date for the same group, room, or teacher — checked and inserted ' +
      'inside a serializable transaction so concurrent requests cannot double-book.',
  })
  @ApiBody({ type: CreateCourseSessionDto })
  @ApiCreatedResponse({
    description: 'Course session created with status SCHEDULED.',
    type: CourseSessionResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation failed, endTime is not after startTime, the group/course/teacher is inactive/deleted, or the room belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      "The teaching assignment's group belongs to a different branch.",
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Teaching assignment or room not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'Overlapping session for this group, room, or teacher on the same date.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(
    @Body() dto: CreateCourseSessionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.courseSessionsService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List course sessions',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted session, optionally filtered by ' +
      'date, dateFrom/dateTo, courseId, groupId, teacherId, and/or branchId. ADMIN is always scoped to ' +
      'their own branch. Paginated, ordered by date then start time.',
  })
  @ApiOkResponse({ type: CourseSessionListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListCourseSessionsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.courseSessionsService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single course session',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any session. ADMIN may only fetch a session in their own branch.',
  })
  @ApiParam({
    name: 'id',
    description: 'CourseSession id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: CourseSessionResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Session belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No session with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.courseSessionsService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a course session',
    description:
      'Requires a valid access token. A cancelled session cannot be updated. Re-checks room/teacher/group ' +
      'overlap against the updated date/time (excluding this session itself) inside a serializable ' +
      'transaction. The teaching assignment (and thus the group and teacher) cannot be changed through this ' +
      'endpoint.',
  })
  @ApiParam({
    name: 'id',
    description: 'CourseSession id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: UpdateCourseSessionDto })
  @ApiOkResponse({ type: CourseSessionResponseDto })
  @ApiBadRequestResponse({
    description:
      'The session is cancelled, endTime is not after startTime, or the room belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Session belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No session with this id, or the target room does not exist.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'Overlapping session for this group, room, or teacher on the same date.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourseSessionDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.courseSessionsService.update(id, dto, user);
  }

  @Patch(':id/cancel')
  @ApiOperation({
    summary: 'Cancel a course session',
    description:
      'Requires a valid access token. Sets status to CANCELLED; the record is never deleted. A cancelled ' +
      'session is excluded from conflict checks and from daily attendance check-in.',
  })
  @ApiParam({
    name: 'id',
    description: 'CourseSession id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Session cancelled.',
    type: CourseSessionResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Session belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No session with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.courseSessionsService.cancel(id, user);
  }
}
