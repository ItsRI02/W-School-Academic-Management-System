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
import { SubjectsService } from './subjects.service';
import { CreateSubjectDto } from './dto/create-subject.dto';
import { UpdateSubjectDto } from './dto/update-subject.dto';
import { SubjectResponseDto } from './dto/subject-response.dto';
import { SubjectListResponseDto } from './dto/subject-list-response.dto';
import { SubjectCourseResponseDto } from './dto/subject-course-response.dto';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Subjects')
@ApiBearerAuth('access-token')
@Controller('subjects')
export class SubjectsController {
  constructor(private readonly subjectsService: SubjectsService) {}

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Create a subject',
    description:
      'SUPER_ADMIN only. Subjects are a reusable, academy-wide catalog (e.g. "Grammar", "Speaking") — not ' +
      'branch-scoped and not duplicated per course — so a single branch ADMIN must not be able to change ' +
      'the modules every other branch teaches. Reading the catalog stays open to both roles, since ADMINs ' +
      'need it to register teacher qualifications and build groups. The name must be unique.',
  })
  @ApiBody({ type: CreateSubjectDto })
  @ApiCreatedResponse({
    description: 'Subject created.',
    type: SubjectResponseDto,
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
    description: 'A subject with this name already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateSubjectDto) {
    return this.subjectsService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List subjects',
    description:
      'Requires a valid access token. Returns every non-deleted subject, paginated.',
  })
  @ApiOkResponse({ type: SubjectListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(@Query() query: PaginationQueryDto) {
    return this.subjectsService.findAll(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single subject',
    description: 'Requires a valid access token.',
  })
  @ApiParam({ name: 'id', description: 'Subject id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: SubjectResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No subject with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.subjectsService.findById(id);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update a subject',
    description:
      'SUPER_ADMIN only — the subject catalog is shared by every branch. Only the fields present in the ' +
      'request body are changed.',
  })
  @ApiParam({ name: 'id', description: 'Subject id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateSubjectDto })
  @ApiOkResponse({ type: SubjectResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No subject with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A subject with this name already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSubjectDto,
  ) {
    return this.subjectsService.update(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Soft-delete a subject',
    description:
      'SUPER_ADMIN only — deleting a shared subject removes a module every branch may be teaching. A ' +
      'soft-deleted subject can no longer be attached to new courses, but existing course associations are ' +
      'preserved.',
  })
  @ApiParam({ name: 'id', description: 'Subject id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Subject soft-deleted.',
    type: SubjectResponseDto,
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
    description: 'No subject with this id, or it is already soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async softDelete(@Param('id', ParseUUIDPipe) id: string) {
    return this.subjectsService.softDelete(id);
  }

  @Get(':id/courses')
  @ApiOperation({
    summary: 'List courses this subject belongs to',
    description: 'Requires a valid access token.',
  })
  @ApiParam({ name: 'id', description: 'Subject id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: SubjectCourseResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No subject with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listCourses(@Param('id', ParseUUIDPipe) id: string) {
    return this.subjectsService.listCourses(id);
  }
}
