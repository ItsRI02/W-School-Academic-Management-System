import {
  Body,
  Controller,
  Delete,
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

import { SchedulesService } from './schedules.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateScheduleDto } from './dto/create-schedule.dto';
import { UpdateScheduleDto } from './dto/update-schedule.dto';
import { ListSchedulesQueryDto } from './dto/list-schedules-query.dto';
import { ScheduleResponseDto } from './dto/schedule-response.dto';
import { ScheduleListResponseDto } from './dto/schedule-list-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Schedules')
@ApiBearerAuth('access-token')
@Controller('schedules')
export class SchedulesController {
  constructor(private readonly schedulesService: SchedulesService) {}

  @Post()
  @ApiOperation({
    summary: 'Add a recurring weekly timetable slot',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it, subject to branch ' +
      'isolation. The group is derived from teachingAssignmentId. Rejects an overlapping time on the same ' +
      'day of week for the same group, the same room, or the same teacher (derived from the teaching ' +
      'assignment) — checked and inserted inside a serializable transaction so concurrent requests cannot ' +
      'both succeed and double-book. This is the recurring pattern ("every Monday 09:00-10:30") — not an ' +
      'actual dated occurrence (see /course-sessions for that).',
  })
  @ApiBody({ type: CreateScheduleDto })
  @ApiCreatedResponse({
    description: 'Schedule slot created.',
    type: ScheduleResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation failed, endTime is not after startTime, the group/teacher is inactive/deleted, or the room belongs to a different branch.',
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
      'Overlapping schedule for this group, room, or teacher on the same day.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateScheduleDto, @CurrentUser() user: AuthUser) {
    return this.schedulesService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List recurring schedule slots',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted slot, optionally filtered by ' +
      'groupId, roomId, teacherId, and/or branchId. ADMIN is always scoped to their own branch. Paginated.',
  })
  @ApiOkResponse({ type: ScheduleListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListSchedulesQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.schedulesService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single schedule slot',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any slot. ADMIN may only fetch a slot in their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Schedule id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: ScheduleResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Schedule belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No schedule with this id, or it has been soft-deleted.',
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
    return this.schedulesService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a recurring schedule slot',
    description:
      'Requires a valid access token. Re-checks room/teacher/group overlap against the updated day/time ' +
      '(excluding this slot itself) inside a serializable transaction. The teaching assignment (and thus ' +
      'the group and teacher) cannot be changed through this endpoint — delete and recreate instead.',
  })
  @ApiParam({ name: 'id', description: 'Schedule id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateScheduleDto })
  @ApiOkResponse({ type: ScheduleResponseDto })
  @ApiBadRequestResponse({
    description:
      'endTime is not after startTime, or the room belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Schedule belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No schedule with this id, or the target room does not exist.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'Overlapping schedule for this group, room, or teacher on the same day.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateScheduleDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.schedulesService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a recurring schedule slot',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any slot. ADMIN may only delete a slot in their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Schedule id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Schedule slot soft-deleted.',
    type: ScheduleResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Schedule belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No schedule with this id, or it is already soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async softDelete(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.schedulesService.softDelete(id, user);
  }
}
