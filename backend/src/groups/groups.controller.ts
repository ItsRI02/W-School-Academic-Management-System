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

import { GroupsService } from './groups.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateGroupDto } from './dto/create-group.dto';
import { UpdateGroupDto } from './dto/update-group.dto';
import { ListGroupsQueryDto } from './dto/list-groups-query.dto';
import { GroupResponseDto } from './dto/group-response.dto';
import { GroupListResponseDto } from './dto/group-list-response.dto';
import { GroupStudentResponseDto } from './dto/group-student-response.dto';
import { GroupTeacherResponseDto } from './dto/group-teacher-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Groups')
@ApiBearerAuth('access-token')
@Controller('groups')
export class GroupsController {
  constructor(private readonly groupsService: GroupsService) {}

  @Post()
  @ApiOperation({
    summary: 'Open a new group',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it. A Group belongs ' +
      "to one CourseTerm and one Branch. ADMIN: the group is always opened in the caller's own branch, " +
      'regardless of any branchId sent in the body. SUPER_ADMIN: must supply branchId. The target branch ' +
      "and the term's course must both be active and not soft-deleted. Group names are unique within a " +
      '(term, branch) pair. capacity and at least one teacherId are required — the Group only records ' +
      'which teachers run it; the specific teacher+subject pairing is chosen later per Session/Schedule.',
  })
  @ApiBody({ type: CreateGroupDto })
  @ApiCreatedResponse({ description: 'Group created.', type: GroupResponseDto })
  @ApiBadRequestResponse({
    description:
      'Validation failed, the term/course is missing, deleted, or inactive, the branch is inactive, or a ' +
      "listed teacher is inactive or belongs to a different branch than the group's.",
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'SUPER_ADMIN did not provide branchId, or ADMIN has no branch assigned.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'A group with this name already exists in this term for this branch.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateGroupDto, @CurrentUser() user: AuthUser) {
    return this.groupsService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List groups visible to the current user',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted group, optionally filtered by ' +
      "branchId and/or courseTermId. ADMIN always sees only their own branch's groups, regardless of the " +
      'branchId query parameter. Paginated.',
  })
  @ApiOkResponse({ type: GroupListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListGroupsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.groupsService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single group',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any group. ADMIN may only fetch a group in their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Group id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: GroupResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No group with this id, or it has been soft-deleted.',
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
    return this.groupsService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a group',
    description:
      'Requires a valid access token. SUPER_ADMIN may update any group. ADMIN may only update a group in ' +
      'their own branch. The term and branch assignment cannot be changed through this endpoint. Passing ' +
      "teacherIds replaces the group's full teacher roster: newly listed teachers are provisioned (one " +
      'TeachingAssignment per subject they are registered to teach), and previously listed teachers who are ' +
      "no longer included are soft-deleted from this group's roster.",
  })
  @ApiParam({ name: 'id', description: 'Group id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateGroupDto })
  @ApiOkResponse({ type: GroupResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description:
      'No group with this id, it has been soft-deleted, or a listed teacherId does not exist.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'A group with this name already exists in this term for this branch.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGroupDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.groupsService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a group',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any group. ADMIN may only delete a group in ' +
      'their own branch. A soft-deleted group can no longer receive new enrollments or sessions, but ' +
      'existing history is preserved.',
  })
  @ApiParam({ name: 'id', description: 'Group id (UUID).', format: 'uuid' })
  @ApiOkResponse({ description: 'Group soft-deleted.', type: GroupResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No group with this id, or it is already soft-deleted.',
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
    return this.groupsService.softDelete(id, user);
  }

  @Get(':id/students')
  @ApiOperation({
    summary: 'List students actively enrolled in this group',
    description:
      'Requires a valid access token. Same branch-visibility rule as GET /groups/:id.',
  })
  @ApiParam({ name: 'id', description: 'Group id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: GroupStudentResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No group with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listStudents(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.groupsService.listStudents(id, user);
  }

  @Get(':id/teachers')
  @ApiOperation({
    summary: 'List teachers assigned to this group',
    description:
      'Requires a valid access token. Same branch-visibility rule as GET /groups/:id. Returns the distinct ' +
      'teachers currently assigned to this group (derived from TeachingAssignment) — used to drive a ' +
      "Session/Schedule form's teacher picker so only this group's own teachers can be selected for it.",
  })
  @ApiParam({ name: 'id', description: 'Group id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: GroupTeacherResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No group with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listTeachers(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.groupsService.listTeachers(id, user);
  }
}
