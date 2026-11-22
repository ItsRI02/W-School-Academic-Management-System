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

import { EnrollmentsService } from './enrollments.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateEnrollmentDto } from './dto/create-enrollment.dto';
import { UpdateEnrollmentDto } from './dto/update-enrollment.dto';
import { ListEnrollmentsQueryDto } from './dto/list-enrollments-query.dto';
import { EnrollmentResponseDto } from './dto/enrollment-response.dto';
import { EnrollmentListResponseDto } from './dto/enrollment-list-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Enrollments')
@ApiBearerAuth('access-token')
@Controller('enrollments')
export class EnrollmentsController {
  constructor(private readonly enrollmentsService: EnrollmentsService) {}

  @Post()
  @ApiOperation({
    summary: 'Enroll a student into a group',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it, subject to branch ' +
      'isolation (ADMIN may only enroll into a group in their own branch). The course and term are derived ' +
      'from the group. Verifies: the student and group both exist and are not soft-deleted; the group and ' +
      "its course are active; the group's branch matches the student's branch; the student does not already " +
      'have an ACTIVE enrollment in this course (one active enrollment per student per course, across all ' +
      "terms — enforced by a database constraint in addition to this check); and the group's capacity, if " +
      'any, is not already full. Capacity and uniqueness are enforced inside a serializable transaction, so ' +
      'concurrent enrollment attempts cannot both succeed and overshoot capacity.',
  })
  @ApiBody({ type: CreateEnrollmentDto })
  @ApiCreatedResponse({
    description: 'Enrollment created with status ACTIVE.',
    type: EnrollmentResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation failed, the group/course is inactive or deleted, or the group and student belong to different branches.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: "The group belongs to a branch other than the caller's own.",
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Student or group not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'Student already has an active enrollment in this course, or the group is at full capacity.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async enroll(
    @Body() dto: CreateEnrollmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.enrollmentsService.enroll(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List enrollments',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted enrollment, optionally filtered by ' +
      'studentId, courseId, groupId, status, and/or branchId. ADMIN is always scoped to their own branch ' +
      "(derived from the enrollment's group), regardless of the branchId query parameter. Paginated.",
  })
  @ApiOkResponse({ type: EnrollmentListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListEnrollmentsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.enrollmentsService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single enrollment',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any enrollment. ADMIN may only fetch one whose group belongs to their own branch.',
  })
  @ApiParam({
    name: 'id',
    description: 'Enrollment id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: EnrollmentResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Enrollment belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No enrollment with this id, or it has been soft-deleted.',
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
    return this.enrollmentsService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Move an enrolled student to a different group',
    description:
      'Requires a valid access token. Only an ACTIVE enrollment can be moved. The target group must belong ' +
      'to the same course term as the current one (moving to a different course requires cancelling this ' +
      'enrollment and creating a new one) and must not be at full capacity — re-checked inside a ' +
      'serializable transaction.',
  })
  @ApiParam({
    name: 'id',
    description: 'Enrollment id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: UpdateEnrollmentDto })
  @ApiOkResponse({ type: EnrollmentResponseDto })
  @ApiBadRequestResponse({
    description:
      'The enrollment is not ACTIVE, the target group is inactive/deleted, or it belongs to a different course term.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Enrollment or target group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Enrollment or target group not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'The target group is at full capacity.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async moveGroup(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEnrollmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.enrollmentsService.moveGroup(id, dto, user);
  }

  @Post(':id/cancel')
  @ApiOperation({
    summary: 'Cancel an enrollment',
    description:
      'Requires a valid access token. Sets status to CANCELLED; the record is never deleted. Cancelling ' +
      'frees the student to re-enroll in the same course later (the uniqueness rule only blocks a second ' +
      'ACTIVE enrollment).',
  })
  @ApiParam({
    name: 'id',
    description: 'Enrollment id (UUID).',
    format: 'uuid',
  })
  @ApiCreatedResponse({
    description: 'Enrollment cancelled.',
    type: EnrollmentResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Enrollment belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No enrollment with this id.',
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
    return this.enrollmentsService.cancel(id, user);
  }
}
