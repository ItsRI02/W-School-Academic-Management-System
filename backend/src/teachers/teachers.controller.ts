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

import { UserRole } from '../../generated/prisma/client';
import { TeachersService } from './teachers.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateTeacherDto } from './dto/create-teacher.dto';
import { UpdateTeacherDto } from './dto/update-teacher.dto';
import { ListTeachersQueryDto } from './dto/list-teachers-query.dto';
import { TeacherResponseDto } from './dto/teacher-response.dto';
import { TeacherListResponseDto } from './dto/teacher-list-response.dto';
import { TeacherCourseResponseDto } from './dto/teacher-course-response.dto';
import { TeacherSubjectResponseDto } from './dto/teacher-subject-response.dto';
import { UpdateTeacherAccountDto } from './dto/update-teacher-account.dto';
import { CreateTeacherAccountDto } from './dto/create-teacher-account.dto';
import { TeacherAccountResponseDto } from './dto/teacher-account-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Teachers')
@ApiBearerAuth('access-token')
@Controller('teachers')
export class TeachersController {
  constructor(private readonly teachersService: TeachersService) {}

  @Post()
  @ApiOperation({
    summary: 'Register a new teacher',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it. ADMIN: the ' +
      "teacher is always created in the caller's own branch, regardless of any branchId sent in the body. " +
      'SUPER_ADMIN: must supply branchId. The target branch must be active and not soft-deleted. A teacher ' +
      'belongs to exactly one branch.',
  })
  @ApiBody({ type: CreateTeacherDto })
  @ApiCreatedResponse({
    description: 'Teacher created.',
    type: TeacherResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Validation failed, or the target branch is missing/inactive.',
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
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateTeacherDto, @CurrentUser() user: AuthUser) {
    return this.teachersService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List teachers visible to the current user',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted teacher, optionally filtered by ' +
      "branchId. ADMIN always sees only their own branch's teachers, regardless of the branchId query " +
      'parameter. Paginated.',
  })
  @ApiOkResponse({
    description: 'Paginated list of teachers.',
    type: TeacherListResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListTeachersQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single teacher',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any teacher. ADMIN may only fetch a teacher belonging to their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: TeacherResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id, or it has been soft-deleted.',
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
    return this.teachersService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a teacher',
    description:
      'Requires a valid access token. SUPER_ADMIN may update any teacher. ADMIN may only update a teacher ' +
      'belonging to their own branch. The branch assignment itself cannot be changed through this endpoint.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateTeacherDto })
  @ApiOkResponse({ type: TeacherResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTeacherDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a teacher',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any teacher. ADMIN may only delete a teacher ' +
      'belonging to their own branch. Soft-deleted teachers cannot be rostered onto new courses or assigned ' +
      'to new groups/subjects, but existing historical assignments are preserved.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Teacher soft-deleted.',
    type: TeacherResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id, or it is already soft-deleted.',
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
    return this.teachersService.softDelete(id, user);
  }

  @Get(':id/account')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: "Get a teacher's login account, rank and score",
    description:
      'SUPER_ADMIN only. Returns the login email and role of the linked account (or hasAccount=false), ' +
      'plus rank and score. The password hash is never returned.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: TeacherAccountResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  async getAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.getAccount(id, user);
  }

  @Post(':id/account')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Create the login account of a teacher who has none',
    description:
      'SUPER_ADMIN only. Creates a User (email + bcrypt-hashed password + role) and links it to this ' +
      'existing teacher — no teacher record is created. Rank and score may be set in the same call. ' +
      'Refused with 409 when the teacher already has an account (use PATCH to edit it) or the email is ' +
      'taken. The password is never returned.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiBody({ type: CreateTeacherAccountDto })
  @ApiCreatedResponse({ type: TeacherAccountResponseDto })
  @ApiBadRequestResponse({
    description:
      'Validation failed, the rank is missing/inactive, or the score is outside the configured range.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'The teacher already has an account, or another account already uses this email.',
    type: ErrorResponseDto,
  })
  async createAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateTeacherAccountDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.createAccount(id, dto, user);
  }

  @Patch(':id/account')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: "Set a teacher's email, password, role, rank and score",
    description:
      'SUPER_ADMIN only — neither an ADMIN nor the teacher themselves can change any of these. Every field ' +
      "is optional; only the ones sent are changed. The teacher's account is created on the first call that " +
      'supplies both email and password, and updated in place afterwards. Setting a password invalidates ' +
      "every existing session of the teacher's account. The password is stored as a bcrypt hash and is " +
      'never returned.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateTeacherAccountDto })
  @ApiOkResponse({ type: TeacherAccountResponseDto })
  @ApiBadRequestResponse({
    description:
      'Validation failed, the rank is missing/inactive, or email+password were not both supplied for a ' +
      'teacher that has no account yet.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'Another account already uses this email.',
    type: ErrorResponseDto,
  })
  async updateAccount(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTeacherAccountDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.updateAccount(id, dto, user);
  }

  @Get(':id/courses')
  @ApiOperation({
    summary: 'List courses this teacher is rostered to teach',
    description:
      'Requires a valid access token. Same branch-visibility rule as GET /teachers/:id.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: TeacherCourseResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listCourses(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.listCourses(id, user);
  }

  @Get(':id/subjects')
  @ApiOperation({
    summary: 'List subjects this teacher teaches',
    description:
      'Requires a valid access token. Same branch-visibility rule as GET /teachers/:id. Returns the ' +
      "teacher's registered subjects (TeacherSubject), independent of any specific Group — used to drive " +
      "the teacher-edit checkbox list and the Group form's teacher-scoped subject filter. Distinct from " +
      'any specific TeachingAssignment.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: TeacherSubjectResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No teacher with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listSubjects(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.listSubjects(id, user);
  }

  @Post(':id/courses/:courseId')
  @ApiOperation({
    summary: 'Roster this teacher onto a course',
    description:
      "Requires a valid access token. Adds the teacher to the course's teacher roster (CourseTeacher), " +
      "independent of any specific Group assignment. The teacher must belong to the caller's own branch " +
      '(unless SUPER_ADMIN) and must be active; the course must exist and not be soft-deleted.',
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'courseId',
    description: 'Course id (UUID).',
    format: 'uuid',
  })
  @ApiCreatedResponse({
    description: 'Updated course roster for this teacher.',
    type: TeacherCourseResponseDto,
    isArray: true,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Teacher not found/inactive, or course not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'This teacher is already rostered on this course.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async assignCourse(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.assignCourse(id, courseId, user);
  }

  @Delete(':id/courses/:courseId')
  @ApiOperation({
    summary: 'Remove this teacher from a course roster',
    description:
      "Requires a valid access token. The teacher must belong to the caller's own branch (unless SUPER_ADMIN).",
  })
  @ApiParam({ name: 'id', description: 'Teacher id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'courseId',
    description: 'Course id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Updated course roster for this teacher.',
    type: TeacherCourseResponseDto,
    isArray: true,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Teacher belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Teacher not found, or not rostered on this course.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async unassignCourse(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('courseId', ParseUUIDPipe) courseId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.teachersService.unassignCourse(id, courseId, user);
  }
}
