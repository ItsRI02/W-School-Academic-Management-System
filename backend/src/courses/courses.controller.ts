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

import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../../generated/prisma/client';
import { CoursesService } from './courses.service';
import { CreateCourseDto } from './dto/create-course.dto';
import { UpdateCourseDto } from './dto/update-course.dto';
import { CourseResponseDto } from './dto/course-response.dto';
import { CourseListResponseDto } from './dto/course-list-response.dto';
import { CourseSubjectResponseDto } from './dto/course-subject-response.dto';
import { CourseTeacherResponseDto } from './dto/course-teacher-response.dto';
import { CourseBranchResponseDto } from './dto/course-branch-response.dto';
import { CreateCourseTermDto } from './dto/create-course-term.dto';
import { UpdateCourseTermDto } from './dto/update-course-term.dto';
import { CourseTermResponseDto } from './dto/course-term-response.dto';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Courses')
@ApiBearerAuth('access-token')
@Controller('courses')
export class CoursesController {
  constructor(private readonly coursesService: CoursesService) {}

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Create a course',
    description:
      'SUPER_ADMIN only. Courses are a global catalog entity shared by every branch — head office defines ' +
      'the curriculum once and each branch opens it locally via a branch-scoped Group — so a single branch ' +
      'ADMIN must not be able to change what every other branch teaches. Reading the catalog stays open to ' +
      'both roles. The name must be unique.',
  })
  @ApiBody({ type: CreateCourseDto })
  @ApiCreatedResponse({
    description: 'Course created.',
    type: CourseResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A course with this name already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateCourseDto) {
    return this.coursesService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List courses',
    description:
      'Requires a valid access token. Returns every non-deleted course, paginated.',
  })
  @ApiOkResponse({ type: CourseListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(@Query() query: PaginationQueryDto) {
    return this.coursesService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single course',
    description: 'Requires a valid access token.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: CourseResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No course with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.coursesService.findById(id);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update a course',
    description:
      'SUPER_ADMIN only — the catalog is shared by every branch. Only the fields present in the request ' +
      'body are changed.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateCourseDto })
  @ApiOkResponse({ type: CourseResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No course with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A course with this name already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCourseDto,
  ) {
    return this.coursesService.update(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Soft-delete a course',
    description:
      'SUPER_ADMIN only — deleting a shared course stops every branch from enrolling into it, so it is not ' +
      'a branch-level action. A soft-deleted course can no longer receive new terms/groups, but existing ' +
      'history is preserved.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Course soft-deleted.',
    type: CourseResponseDto,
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
    description: 'No course with this id, or it is already soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async softDelete(@Param('id', ParseUUIDPipe) id: string) {
    return this.coursesService.softDelete(id);
  }

  // --------------------------------------------------------------- subjects

  @Get(':id/subjects')
  @ApiOperation({
    summary: 'List subjects attached to this course',
    description: 'Requires a valid access token.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: CourseSubjectResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No course with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listSubjects(@Param('id', ParseUUIDPipe) id: string) {
    return this.coursesService.listSubjects(id);
  }

  @Post(':id/subjects/:subjectId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Attach a subject to this course',
    description:
      'SUPER_ADMIN only — the course/subject curriculum is shared across branches. Both the course and ' +
      'subject must exist and not be soft-deleted.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'subjectId',
    description: 'Subject id (UUID).',
    format: 'uuid',
  })
  @ApiCreatedResponse({
    description: 'Updated subject list for this course.',
    type: CourseSubjectResponseDto,
    isArray: true,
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
    description: 'Course or subject not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'This subject is already attached to this course.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async addSubject(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('subjectId', ParseUUIDPipe) subjectId: string,
  ) {
    return this.coursesService.addSubject(id, subjectId);
  }

  @Delete(':id/subjects/:subjectId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Detach a subject from this course',
    description:
      'SUPER_ADMIN only — the course/subject curriculum is shared across branches.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'subjectId',
    description: 'Subject id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Updated subject list for this course.',
    type: CourseSubjectResponseDto,
    isArray: true,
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
    description: 'Course not found, or this subject is not attached to it.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async removeSubject(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('subjectId', ParseUUIDPipe) subjectId: string,
  ) {
    return this.coursesService.removeSubject(id, subjectId);
  }

  // --------------------------------------------------------------- teachers

  @Get(':id/teachers')
  @ApiOperation({
    summary: 'List teachers rostered on this course',
    description:
      'Requires a valid access token. To roster/unroster a teacher, use POST/DELETE /teachers/:id/courses/:courseId.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: CourseTeacherResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No course with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listTeachers(@Param('id', ParseUUIDPipe) id: string) {
    return this.coursesService.listTeachers(id);
  }

  // --------------------------------------------------------------- branch availability

  @Get(':id/branches')
  @ApiOperation({
    summary: 'List branches currently offering this course',
    description:
      'Requires a valid access token. A branch is considered to "offer" a course implicitly, by running at ' +
      'least one active Group under one of its terms — there is no separate approval/whitelist step.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: CourseBranchResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No course with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listBranches(@Param('id', ParseUUIDPipe) id: string) {
    return this.coursesService.listBranches(id);
  }

  // --------------------------------------------------------------- terms

  @Post(':id/terms')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Open a new term/offering for this course',
    description:
      'SUPER_ADMIN only. A CourseTerm is a time-boxed offering (e.g. "Fall 2026") of a shared course that ' +
      'every branch opens Groups under, so it belongs to the same head-office catalog as the Course itself. ' +
      'The course must be active.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiBody({ type: CreateCourseTermDto })
  @ApiCreatedResponse({
    description: 'Term created.',
    type: CourseTermResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Validation failed, endDate is not after startDate, or the course is not active.',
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
    description: 'No course with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async createTerm(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateCourseTermDto,
  ) {
    return this.coursesService.createTerm(id, dto);
  }

  @Get(':id/terms')
  @ApiOperation({
    summary: 'List terms for this course',
    description: 'Requires a valid access token. Paginated, newest first.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: CourseTermResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No course with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listTerms(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.coursesService.listTerms(id, query);
  }

  @Get(':id/terms/:termId')
  @ApiOperation({
    summary: 'Get a single term',
    description: 'Requires a valid access token.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'termId',
    description: 'CourseTerm id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: CourseTermResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No term with this id under this course.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findTerm(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('termId', ParseUUIDPipe) termId: string,
  ) {
    return this.coursesService.findTermById(id, termId);
  }

  @Patch(':id/terms/:termId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update a term',
    description:
      'SUPER_ADMIN only — the term is shared by every branch running this course. Only the fields present ' +
      'in the request body are changed.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'termId',
    description: 'CourseTerm id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: UpdateCourseTermDto })
  @ApiOkResponse({ type: CourseTermResponseDto })
  @ApiBadRequestResponse({
    description: 'endDate is not after startDate.',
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
    description: 'No term with this id under this course.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async updateTerm(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('termId', ParseUUIDPipe) termId: string,
    @Body() dto: UpdateCourseTermDto,
  ) {
    return this.coursesService.updateTerm(id, termId, dto);
  }

  @Delete(':id/terms/:termId')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Soft-delete a term',
    description:
      'SUPER_ADMIN only — deleting a shared term affects every branch running Groups under it. A ' +
      'soft-deleted term can no longer receive new Groups, but existing history is preserved.',
  })
  @ApiParam({ name: 'id', description: 'Course id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'termId',
    description: 'CourseTerm id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Term soft-deleted.',
    type: CourseTermResponseDto,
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
    description: 'No term with this id under this course.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async softDeleteTerm(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('termId', ParseUUIDPipe) termId: string,
  ) {
    return this.coursesService.softDeleteTerm(id, termId);
  }
}
