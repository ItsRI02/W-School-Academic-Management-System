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

import { TeachingAssignmentsService } from './teaching-assignments.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateTeachingAssignmentDto } from './dto/create-teaching-assignment.dto';
import { UpdateTeachingAssignmentDto } from './dto/update-teaching-assignment.dto';
import { ListTeachingAssignmentsQueryDto } from './dto/list-teaching-assignments-query.dto';
import { TeachingAssignmentResponseDto } from './dto/teaching-assignment-response.dto';
import { TeachingAssignmentListResponseDto } from './dto/teaching-assignment-list-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Teaching Assignments')
@ApiBearerAuth('access-token')
@Controller('teaching-assignments')
export class TeachingAssignmentsController {
  constructor(
    private readonly teachingAssignmentsService: TeachingAssignmentsService,
  ) {}

  @Post()
  @ApiOperation({
    summary: 'Assign a teacher to teach a subject for a group',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it, subject to ' +
      "branch isolation (derived from the group). The teacher must be active and belong to the group's " +
      'branch; the subject must be active. Re-submitting an identical (teacher, subject, group) triple ' +
      'after it was soft-deleted reactivates the existing record instead of creating a duplicate.',
  })
  @ApiBody({ type: CreateTeachingAssignmentDto })
  @ApiCreatedResponse({
    description: 'Teaching assignment created (or reactivated).',
    type: TeachingAssignmentResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      "Validation failed, the group is inactive, the teacher is inactive, or the teacher's branch does not match the group's branch.",
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'The group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Group, teacher, or subject not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'This teacher is already actively assigned to this subject for this group.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(
    @Body() dto: CreateTeachingAssignmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachingAssignmentsService.create(dto, user);
  }

  @Post('resolve')
  @ApiOperation({
    summary:
      'Resolve (and provision if needed) the assignment a Session/Schedule needs',
    description:
      'Requires a valid access token. Used right before POST /course-sessions or POST /schedules: given a ' +
      'group, a teacher, and a subject picked in that order in the UI, independently re-validates that the ' +
      "teacher is actually one of this group's teachers and is actually registered to teach this subject, " +
      'then returns the matching TeachingAssignment (creating or reactivating it if this exact combination ' +
      'was not already provisioned). Distinguishes the two failure reasons with different error messages so ' +
      'the UI can explain exactly what was wrong.',
  })
  @ApiBody({ type: CreateTeachingAssignmentDto })
  @ApiCreatedResponse({
    description:
      'Teaching assignment resolved (existing, reactivated, or newly created).',
    type: TeachingAssignmentResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation failed, the group is inactive, the teacher is inactive, the teacher does not belong to ' +
      'this group, or the teacher is not registered to teach this subject.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'The group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Group, teacher, or subject not found.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async resolve(
    @Body() dto: CreateTeachingAssignmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachingAssignmentsService.resolveForSession(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List teaching assignments',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted assignment, optionally filtered ' +
      'by groupId, teacherId, subjectId, and/or branchId. ADMIN is always scoped to their own branch. Paginated.',
  })
  @ApiOkResponse({ type: TeachingAssignmentListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListTeachingAssignmentsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachingAssignmentsService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single teaching assignment',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any assignment. ADMIN may only fetch an assignment in their own branch.',
  })
  @ApiParam({
    name: 'id',
    description: 'Teaching assignment id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: TeachingAssignmentResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Assignment belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No assignment with this id, or it has been soft-deleted.',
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
    return this.teachingAssignmentsService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Change the teacher and/or subject on a teaching assignment',
    description:
      'Requires a valid access token. The group cannot be changed through this endpoint — soft-delete and ' +
      'recreate instead. A new teacher must belong to the same branch as the group and be active; a new ' +
      'subject must be active.',
  })
  @ApiParam({
    name: 'id',
    description: 'Teaching assignment id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: UpdateTeachingAssignmentDto })
  @ApiOkResponse({ type: TeachingAssignmentResponseDto })
  @ApiBadRequestResponse({
    description:
      "Validation failed, the new teacher is inactive, or the new teacher's branch does not match the group's branch.",
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Assignment belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description:
      'No assignment with this id, or the new teacher/subject does not exist.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'Another assignment already exists for this (teacher, subject, group) triple.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTeachingAssignmentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachingAssignmentsService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a teaching assignment',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any assignment. ADMIN may only delete an ' +
      'assignment in their own branch. Existing Schedules/CourseSessions that reference this assignment are ' +
      'left untouched (historical records).',
  })
  @ApiParam({
    name: 'id',
    description: 'Teaching assignment id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Teaching assignment soft-deleted.',
    type: TeachingAssignmentResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Assignment belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No assignment with this id, or it is already soft-deleted.',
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
    return this.teachingAssignmentsService.softDelete(id, user);
  }
}
