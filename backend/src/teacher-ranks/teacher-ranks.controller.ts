import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';

import { UserRole } from '../../generated/prisma/client';
import { TeacherRanksService } from './teacher-ranks.service';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateTeacherRankDto } from './dto/create-teacher-rank.dto';
import { UpdateTeacherRankDto } from './dto/update-teacher-rank.dto';
import { TeacherRankResponseDto } from './dto/teacher-rank-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

// The rank catalog is academy-wide, like Courses and Subjects, so it is managed
// by SUPER_ADMIN only. A teacher reads their own rank through GET /teachers/me.
@ApiTags('Teacher Ranks')
@ApiBearerAuth('access-token')
@Roles(UserRole.SUPER_ADMIN)
@Controller('teacher-ranks')
export class TeacherRanksController {
  constructor(private readonly teacherRanksService: TeacherRanksService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a teacher rank',
    description: 'SUPER_ADMIN only.',
  })
  @ApiBody({ type: CreateTeacherRankDto })
  @ApiCreatedResponse({ type: TeacherRankResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation failed.',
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
  @ApiConflictResponse({
    description: 'A rank with this name already exists.',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateTeacherRankDto) {
    return this.teacherRanksService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List every teacher rank',
    description:
      'SUPER_ADMIN only. Not paginated — the catalog is small. Ordered by sortOrder, then name.',
  })
  @ApiOkResponse({ type: [TeacherRankResponseDto] })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  async findAll() {
    return this.teacherRanksService.findAll();
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a teacher rank',
    description: 'SUPER_ADMIN only.',
  })
  @ApiParam({ name: 'id', description: 'Rank id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateTeacherRankDto })
  @ApiOkResponse({ type: TeacherRankResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation failed.',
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
    description: 'No rank with this id.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A rank with this name already exists.',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateTeacherRankDto,
  ) {
    return this.teacherRanksService.update(id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Delete a teacher rank',
    description:
      'SUPER_ADMIN only. Refused with 409 while any teacher still holds the rank — reassign them, or set ' +
      'isActive=false to retire the rank without touching its holders.',
  })
  @ApiParam({ name: 'id', description: 'Rank id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: TeacherRankResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No rank with this id.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'The rank is still assigned to at least one teacher.',
    type: ErrorResponseDto,
  })
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.teacherRanksService.remove(id);
  }
}
