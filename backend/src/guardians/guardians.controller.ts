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

import { GuardiansService } from './guardians.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateGuardianDto } from './dto/create-guardian.dto';
import { UpdateGuardianDto } from './dto/update-guardian.dto';
import { LinkGuardianDto } from './dto/link-guardian.dto';
import { GuardianResponseDto } from './dto/guardian-response.dto';
import { GuardianListResponseDto } from './dto/guardian-list-response.dto';
import { GuardianStudentResponseDto } from './dto/guardian-student-response.dto';
import { StudentGuardianResponseDto } from './dto/student-guardian-response.dto';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Guardians')
@ApiBearerAuth('access-token')
@Controller('guardians')
export class GuardiansController {
  constructor(private readonly guardiansService: GuardiansService) {}

  @Post()
  @ApiOperation({
    summary: 'Register a new guardian',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it. Guardians are not ' +
      'branch-scoped — the same guardian record is linked to students individually via ' +
      'POST /guardians/:id/students/:studentId.',
  })
  @ApiBody({ type: CreateGuardianDto })
  @ApiCreatedResponse({
    description: 'Guardian created.',
    type: GuardianResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateGuardianDto) {
    return this.guardiansService.create(dto);
  }

  @Get()
  @ApiOperation({
    summary: 'List guardians',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted guardian. ADMIN sees only ' +
      'guardians linked to a non-deleted student in their own branch — a Guardian has no branchId of its ' +
      'own, so its branch is the branch(es) of the students it is linked to. Paginated.',
  })
  @ApiOkResponse({ type: GuardianListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller has role ADMIN but no branchId assigned.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.guardiansService.findAll(query, user);
  }

  @Get('students/:studentId')
  @ApiOperation({
    summary: 'View guardians associated with a student',
    description:
      'Requires a valid access token. SUPER_ADMIN may view any student. ADMIN may only view a student in their own branch.',
  })
  @ApiParam({
    name: 'studentId',
    description: 'Student id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: StudentGuardianResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Student belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No student with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listGuardiansForStudent(
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.guardiansService.listGuardiansForStudent(studentId, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single guardian',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any guardian. ADMIN may only fetch a guardian ' +
      'linked to a non-deleted student in their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Guardian id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: GuardianResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'Guardian is not linked to any student in the caller’s branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No guardian with this id, or it has been soft-deleted.',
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
    return this.guardiansService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a guardian',
    description:
      'Requires a valid access token. SUPER_ADMIN may update any guardian. ADMIN may only update a ' +
      'guardian linked to a non-deleted student in their own branch — parent contact details are PII and ' +
      'must not be editable from another branch. Only the fields present in the request body are changed.',
  })
  @ApiParam({ name: 'id', description: 'Guardian id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateGuardianDto })
  @ApiOkResponse({ type: GuardianResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'Guardian is not linked to any student in the caller’s branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No guardian with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGuardianDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.guardiansService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a guardian',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any guardian. ADMIN may only delete a ' +
      'guardian linked to a non-deleted student in their own branch. Existing student-guardian links are ' +
      'preserved as historical records; the guardian just stops appearing in normal lookups.',
  })
  @ApiParam({ name: 'id', description: 'Guardian id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Guardian soft-deleted.',
    type: GuardianResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'Guardian is not linked to any student in the caller’s branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No guardian with this id, or it is already soft-deleted.',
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
    return this.guardiansService.softDelete(id, user);
  }

  @Get(':id/students')
  @ApiOperation({
    summary: 'View students associated with a guardian',
    description:
      'Requires a valid access token. ADMIN only sees students in their own branch; SUPER_ADMIN sees all.',
  })
  @ApiParam({ name: 'id', description: 'Guardian id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: GuardianStudentResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No guardian with this id.',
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
    return this.guardiansService.listStudents(id, user);
  }

  @Post(':id/students/:studentId')
  @ApiOperation({
    summary: 'Link a guardian to a student',
    description:
      'Requires a valid access token. SUPER_ADMIN may link any student; ADMIN may only link a student in ' +
      'their own branch. Duplicate active links are rejected. Re-linking a previously unlinked pair ' +
      'reactivates the existing relationship record (with the newly given relationship/isPrimary) instead ' +
      'of creating a second one.',
  })
  @ApiParam({ name: 'id', description: 'Guardian id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'studentId',
    description: 'Student id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: LinkGuardianDto })
  @ApiCreatedResponse({
    description: 'Updated student list for this guardian.',
    type: GuardianStudentResponseDto,
    isArray: true,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Student belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'Guardian or student not found.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'This guardian is already linked to this student.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async link(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Body() dto: LinkGuardianDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.guardiansService.link(id, studentId, dto, user);
  }

  @Delete(':id/students/:studentId')
  @ApiOperation({
    summary: 'Unlink a guardian from a student',
    description:
      'Requires a valid access token. SUPER_ADMIN may unlink any student; ADMIN may only unlink a student ' +
      'in their own branch. Soft-unlinks — the relationship record is preserved for history.',
  })
  @ApiParam({ name: 'id', description: 'Guardian id (UUID).', format: 'uuid' })
  @ApiParam({
    name: 'studentId',
    description: 'Student id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Updated student list for this guardian.',
    type: GuardianStudentResponseDto,
    isArray: true,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Student belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description:
      'Guardian/student not found, or this guardian is not linked to this student.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async unlink(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.guardiansService.unlink(id, studentId, user);
  }
}
