import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import { AuthUser } from '../auth/types/auth-user.type';
import { BranchesService } from './branches.services';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateBranchDto } from './dto/create-branch.dto';
import { UpdateBranchDto } from './dto/update-branch.dto';
import { BranchResponseDto } from './dto/branch-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';
import { assertBranchAccess } from '../common/branch-scope.util';
import { UserRole } from '../../generated/prisma/client';

@ApiTags('Branches')
@ApiBearerAuth('access-token')
@Controller('branches')
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @Get()
  @ApiExtraModels(BranchResponseDto)
  @ApiOperation({
    summary: 'List branches visible to the current user',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it, but the response ' +
      'shape differs by role. SUPER_ADMIN receives the full list of every non-deleted branch, ordered by ' +
      'name. ADMIN receives a single branch object — their own assigned branch — instead of an array, since ' +
      'an ADMIN can only ever see one branch.',
  })
  @ApiOkResponse({
    description:
      'SUPER_ADMIN: array of every non-deleted Branch, ordered by name. ADMIN: the single Branch the ' +
      'caller is assigned to.',
    schema: {
      oneOf: [
        { type: 'array', items: { $ref: getSchemaPath(BranchResponseDto) } },
        { $ref: getSchemaPath(BranchResponseDto) },
      ],
    },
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
  async findAll(@CurrentUser() user: AuthUser) {
    if (user.role === UserRole.SUPER_ADMIN) {
      return this.branchesService.findAll();
    }

    if (!user.branchId) {
      throw new ForbiddenException('user is not assigned to branch');
    }

    return this.branchesService.findById(user.branchId);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single branch by id',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any non-deleted branch. ADMIN may only fetch ' +
      'their own assigned branch.',
  })
  @ApiParam({ name: 'id', description: 'Branch id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Branch found and accessible to the caller.',
    type: BranchResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'ADMIN has no branch assigned, or requested a branch other than their own.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No branch with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    assertBranchAccess(user, id);
    const branch = await this.branchesService.findById(id);
    if (!branch) {
      throw new NotFoundException('Branch not found');
    }
    return branch;
  }

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Create a new branch',
    description:
      'SUPER_ADMIN only. Branch name and code must both be unique across the academy.',
  })
  @ApiBody({ type: CreateBranchDto })
  @ApiCreatedResponse({
    description: 'Branch created.',
    type: BranchResponseDto,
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
    description: 'A branch with this name or code already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateBranchDto) {
    return this.branchesService.create(dto);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update a branch',
    description:
      'SUPER_ADMIN only. Only the fields present in the request body are changed.',
  })
  @ApiParam({ name: 'id', description: 'Branch id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateBranchDto })
  @ApiOkResponse({ description: 'Branch updated.', type: BranchResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No branch with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A branch with this name or code already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBranchDto,
  ) {
    return this.branchesService.update(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Soft-delete a branch',
    description:
      'SUPER_ADMIN only. Rejected with 409 if the branch still has active (non-deleted) users, students, ' +
      'teachers, rooms, or groups — those must be reassigned or removed first. This is a soft delete: the ' +
      'branch is flagged isDeleted=true (and isActive=false) and excluded from subsequent lookups, but is ' +
      'never removed from the database. No new branch-scoped resource may be created under a deleted branch.',
  })
  @ApiParam({ name: 'id', description: 'Branch id (UUID).', format: 'uuid' })
  @ApiOkResponse({
    description: 'Branch soft-deleted.',
    type: BranchResponseDto,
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
    description: 'No branch with this id, or it is already soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'The branch still has active users, students, teachers, rooms, or groups.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  async softDelete(@Param('id', ParseUUIDPipe) id: string) {
    return this.branchesService.softDelete(id);
  }
}
