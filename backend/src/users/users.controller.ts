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
  SetMetadata,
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

import { UsersService } from './users.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { ALL_ROLES } from '../auth/roles.constants';
import { AuthUserResponseDto } from '../auth/dto/auth-user-response.dto';
import { SuccessResponseDto } from '../auth/dto/success-response.dto';
import { RoleTestResponseDto } from './dto/role-test-response.dto';
import { CreateAdminUserDto } from './dto/create-admin-user.dto';
import { UpdateAdminUserDto } from './dto/update-admin-user.dto';
import { ListAdminUsersQueryDto } from './dto/list-admin-users-query.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { UpdateOwnProfileDto } from './dto/update-own-profile.dto';
import { ChangeOwnPasswordDto } from './dto/change-own-password.dto';
import { UserResponseDto } from './dto/user-response.dto';
import { UserListResponseDto } from './dto/user-list-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Users')
@ApiBearerAuth('access-token')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Get the current user (alias of GET /auth/me)',
    description:
      'Requires a valid access token. Returns the same authenticated-user payload as GET /auth/me. ' +
      'Accessible to every role, including teacher accounts.',
  })
  @ApiOkResponse({ type: AuthUserResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  getMe(@CurrentUser() user: any) {
    return user;
  }

  @Patch('me')
  @ApiOperation({
    summary: 'Update your own profile (first/last name)',
    description:
      'Requires a valid access token. Any authenticated user (ADMIN or SUPER_ADMIN) may update their own ' +
      'first/last name. There is no way to modify another user through this endpoint.',
  })
  @ApiBody({ type: UpdateOwnProfileDto })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async updateOwnProfile(
    @Body() dto: UpdateOwnProfileDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.usersService.updateOwnProfile(user.userId, dto);
  }

  @Post('me/change-password')
  @SetMetadata('allowTemporaryPassword', true)
  @Roles(...ALL_ROLES)
  @ApiOperation({
    summary: 'Change your own password',
    description:
      'Requires a valid access token and the correct current password; open to every role, including ' +
      'teacher accounts. On success, every existing session ' +
      'for this account is invalidated (the same tokenVersion/refresh-token mechanism as POST ' +
      '/auth/logout-all) — including the access token used to make this very request — so the client must ' +
      'sign in again afterward.',
  })
  @ApiBody({ type: ChangeOwnPasswordDto })
  @ApiCreatedResponse({
    description: 'Password changed; all sessions invalidated.',
    type: SuccessResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Validation failed (new password too short).',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing/invalid/expired access token, or currentPassword is incorrect.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async changeOwnPassword(
    @Body() dto: ChangeOwnPasswordDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.usersService.changeOwnPassword(user.userId, dto);
  }

  @Get('admin-test')
  @Roles(UserRole.ADMIN, UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Diagnostic endpoint restricted to ADMIN or SUPER_ADMIN',
    description:
      'Requires a valid access token whose role is ADMIN or SUPER_ADMIN. Exists to verify RolesGuard ' +
      "behavior and carries no business logic. Returns a static confirmation message plus the caller's " +
      'identity.',
  })
  @ApiOkResponse({ type: RoleTestResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'Authenticated, but the JWT role is not permitted for this endpoint (RolesGuard).',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  adminTest(@CurrentUser() user: any) {
    return {
      message: 'You have admin access',
      user,
    };
  }

  @Get('super-admin-test')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Diagnostic endpoint restricted to SUPER_ADMIN',
    description:
      'Requires a valid access token with role SUPER_ADMIN. Exists to verify RolesGuard behavior and ' +
      "carries no business logic. Returns a static confirmation message plus the caller's identity.",
  })
  @ApiOkResponse({ type: RoleTestResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'Authenticated with role ADMIN — only SUPER_ADMIN may call this endpoint.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description:
      'Default global rate limit exceeded (100 requests/minute per client).',
    type: ErrorResponseDto,
  })
  superAdminTest(@CurrentUser() user: any) {
    return {
      message: 'You have SUPER_ADMIN access',
      user,
    };
  }

  // ==========================================================
  // Admin management — SUPER_ADMIN only. Scoped to role=ADMIN
  // accounts; a SUPER_ADMIN can never be targeted through these.
  // ==========================================================

  @Post()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Create a new ADMIN account',
    description:
      'SUPER_ADMIN only. Always creates a user with role ADMIN — there is no way to create another ' +
      'SUPER_ADMIN through this endpoint. The target branch must be active and not soft-deleted. Email ' +
      'must be unique across the academy.',
  })
  @ApiBody({ type: CreateAdminUserDto })
  @ApiCreatedResponse({ description: 'Admin created.', type: UserResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation failed, or the target branch is missing/inactive.',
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
    description: 'A user with this email already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateAdminUserDto) {
    return this.usersService.createAdmin(dto);
  }

  @Get()
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'List ADMIN accounts',
    description:
      'SUPER_ADMIN only. Returns every non-deleted ADMIN account, optionally filtered by branchId. Paginated.',
  })
  @ApiOkResponse({ type: UserListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(@Query() query: ListAdminUsersQueryDto) {
    return this.usersService.findAllAdmins(query);
  }

  @Get(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get a single ADMIN account',
    description: 'SUPER_ADMIN only.',
  })
  @ApiParam({ name: 'id', description: 'User id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Caller is not SUPER_ADMIN.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No ADMIN account with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.findAdminById(id);
  }

  @Patch(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update an ADMIN account',
    description:
      'SUPER_ADMIN only. Only the fields present in the request body are changed. Does not change the ' +
      'password — use POST /users/:id/reset-password for that.',
  })
  @ApiParam({ name: 'id', description: 'User id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateAdminUserDto })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation failed, or the target branch is missing/inactive.',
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
    description: 'No ADMIN account with this id.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A user with this email already exists.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateAdminUserDto,
  ) {
    return this.usersService.updateAdmin(id, dto);
  }

  @Delete(':id')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Soft-delete an ADMIN account',
    description:
      'SUPER_ADMIN only. Deactivates and soft-deletes the account and immediately invalidates all of its ' +
      'sessions. A SUPER_ADMIN cannot delete their own account through this endpoint.',
  })
  @ApiParam({ name: 'id', description: 'User id (UUID).', format: 'uuid' })
  @ApiOkResponse({ description: 'Admin soft-deleted.', type: UserResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description:
      'Caller is not SUPER_ADMIN, or attempted to delete their own account.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No ADMIN account with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.usersService.softDeleteAdmin(id, user);
  }

  @Post(':id/reset-password')
  @Roles(UserRole.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Set a new password for an ADMIN account',
    description:
      'SUPER_ADMIN only. Sets the password directly (no email/token flow) and immediately invalidates all ' +
      "of the target account's existing sessions via the tokenVersion/refresh-token mechanism.",
  })
  @ApiParam({ name: 'id', description: 'User id (UUID).', format: 'uuid' })
  @ApiBody({ type: ResetPasswordDto })
  @ApiCreatedResponse({
    description: 'Password reset; target account sessions invalidated.',
    type: SuccessResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Validation failed (new password too short).',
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
    description: 'No ADMIN account with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async resetPassword(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ResetPasswordDto,
  ) {
    return this.usersService.resetAdminPassword(id, dto);
  }
}
