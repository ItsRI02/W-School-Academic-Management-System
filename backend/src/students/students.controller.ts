import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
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

import { StudentsService } from './students.service';
import { CreateStudentDto } from './dto/create-student.dto';

import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';

import { UserRole } from '../../generated/prisma/client';
import { UpdateStudentDto } from './dto/update-student.dto';
import { ListStudentsQueryDto } from './dto/list-students-query.dto';
import { StudentResponseDto } from './dto/student-response.dto';
import { StudentListResponseDto } from './dto/student-list-response.dto';
import { StudentDetailResponseDto } from './dto/student-detail-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Students')
@ApiBearerAuth('access-token')
@Controller('students')
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) {}

  @Post()
  @ApiOperation({
    summary: 'Register a new student',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it, but branch ' +
      "selection differs by role. ADMIN: the student is always created in the caller's own assigned " +
      'branch — any branchId sent in the request body is ignored. SUPER_ADMIN: has no assigned branch, so ' +
      'branchId is required in the request body and selects which branch the student belongs to. The ' +
      'request is rejected if the resolved branch does not exist or is inactive. A unique, human-readable ' +
      'studentCode is generated transactionally as STU_<branchCode>_<4-digit branch-scoped sequence> ' +
      '(e.g. STU_CHL_0001).',
  })
  @ApiBody({ type: CreateStudentDto })
  @ApiCreatedResponse({
    description: 'Student created.',
    type: StudentResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Request body failed validation, or the target branch does not exist or is not active.',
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
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async create(
    @Body() createStudentDto: CreateStudentDto,
    @CurrentUser() user: AuthUser,
  ) {
    let branchId: string;

    if (user.role === UserRole.SUPER_ADMIN) {
      // Super Admin has no assigned branch; use the branch from the request body.
      if (!createStudentDto.branchId) {
        throw new ForbiddenException('Superadmin must specify a branch');
      }

      branchId = createStudentDto.branchId;
    } else {
      if (!user.branchId) {
        throw new ForbiddenException('Admin user is not assigned to a branch');
      }
      // Admin is restricted to their branch; the request body cannot override it.
      branchId = user.branchId;
    }

    return this.studentsService.create(createStudentDto, branchId);
  }

  @Get()
  @ApiOperation({
    summary: 'List students visible to the current user',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it. SUPER_ADMIN sees ' +
      'every non-deleted student, optionally filtered by branchId. ADMIN always sees only their own ' +
      "branch's students, regardless of the branchId query parameter. Paginated (page/limit) and ordered by " +
      'last name, then first name. `search` matches first name, last name, student code, student phone and ' +
      'guardian phone in the database, so a caller can find any student in scope without downloading the ' +
      'whole list. `educationLevel` narrows the same query in the database. Both filters are applied to the ' +
      'count as well, so `meta.total` is always the number of students the filter actually matches — a ' +
      'client must read the total from `meta`, never from the length of `data`.',
  })
  @ApiOkResponse({
    description: 'Paginated list of students visible to the caller.',
    type: StudentListResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller has role ADMIN but no branchId assigned.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListStudentsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.studentsService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single student with branch, guardians, and enrollments',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any student. ADMIN may only fetch a student ' +
      'belonging to their own assigned branch. The response includes the full branch record, active ' +
      '(non-deleted) guardian links with guardian details, and active (non-deleted) course-session ' +
      'enrollments.',
  })
  @ApiParam({ name: 'id', description: 'Student id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Student found and accessible to the caller.',
    type: StudentDetailResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'ADMIN has no branch assigned, or the student belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No student with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async findById(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.studentsService.findById(id, user.role, user.branchId);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a student',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any student. ADMIN may only delete a student ' +
      'belonging to their own assigned branch. This is a soft delete: the record is flagged isDeleted=true ' +
      'and excluded from subsequent lookups, but is not removed from the database.',
  })
  @ApiParam({ name: 'id', description: 'Student id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description:
      'Student soft-deleted; the resulting record is returned with isDeleted=true.',
    type: StudentResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'ADMIN has no branch assigned, or the student belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No student with this id, or it is already soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async softDelete(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.studentsService.softDelete(id, user.role, user.branchId);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Partially update a student',
    description:
      'Requires a valid access token. SUPER_ADMIN may update any student. ADMIN may only update a student ' +
      'belonging to their own assigned branch. Only the fields present in the request body are changed; ' +
      'omitted fields are left untouched. branchId and studentCode cannot be changed through this endpoint.',
  })
  @ApiParam({ name: 'id', description: 'Student id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateStudentDto })
  @ApiOkResponse({ description: 'Student updated.', type: StudentResponseDto })
  @ApiBadRequestResponse({
    description: 'Request body failed validation.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'ADMIN has no branch assigned, or the student belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No student with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateStudentDto: UpdateStudentDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.studentsService.update(
      id,
      updateStudentDto,
      user.role,
      user.branchId,
    );
  }
}
