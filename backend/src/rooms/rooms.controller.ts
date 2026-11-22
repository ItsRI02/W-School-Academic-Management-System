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

import { RoomsService } from './rooms.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CreateRoomDto } from './dto/create-room.dto';
import { UpdateRoomDto } from './dto/update-room.dto';
import { ListRoomsQueryDto } from './dto/list-rooms-query.dto';
import { RoomResponseDto } from './dto/room-response.dto';
import { RoomListResponseDto } from './dto/room-list-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Rooms')
@ApiBearerAuth('access-token')
@Controller('rooms')
export class RoomsController {
  constructor(private readonly roomsService: RoomsService) {}

  @Post()
  @ApiOperation({
    summary: 'Register a new room',
    description:
      'Requires a valid access token; any authenticated ADMIN or SUPER_ADMIN may call it. ADMIN: the room ' +
      "is always created in the caller's own branch, regardless of any branchId sent in the body. " +
      'SUPER_ADMIN: must supply branchId. The target branch must be active and not soft-deleted. Room names ' +
      'are unique within a branch.',
  })
  @ApiBody({ type: CreateRoomDto })
  @ApiCreatedResponse({ description: 'Room created.', type: RoomResponseDto })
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
  @ApiConflictResponse({
    description: 'A room with this name already exists in this branch.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async create(@Body() dto: CreateRoomDto, @CurrentUser() user: AuthUser) {
    return this.roomsService.create(dto, user);
  }

  @Get()
  @ApiOperation({
    summary: 'List rooms visible to the current user',
    description:
      'Requires a valid access token. SUPER_ADMIN sees every non-deleted room, optionally filtered by ' +
      "branchId. ADMIN always sees only their own branch's rooms. Paginated.",
  })
  @ApiOkResponse({ type: RoomListResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async findAll(
    @Query() query: ListRoomsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.roomsService.findAll(query, user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a single room',
    description:
      'Requires a valid access token. SUPER_ADMIN may fetch any room. ADMIN may only fetch a room in their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Room id (UUID).', format: 'uuid' })
  @ApiOkResponse({ type: RoomResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Room belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No room with this id, or it has been soft-deleted.',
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
    return this.roomsService.findById(id, user);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update a room',
    description:
      'Requires a valid access token. SUPER_ADMIN may update any room. ADMIN may only update a room in their own branch.',
  })
  @ApiParam({ name: 'id', description: 'Room id (UUID).', format: 'uuid' })
  @ApiBody({ type: UpdateRoomDto })
  @ApiOkResponse({ type: RoomResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Room belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No room with this id, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description: 'A room with this name already exists in this branch.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRoomDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.roomsService.update(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a room',
    description:
      'Requires a valid access token. SUPER_ADMIN may delete any room. ADMIN may only delete a room in ' +
      'their own branch. A soft-deleted room can no longer be assigned to new course sessions or schedules.',
  })
  @ApiParam({ name: 'id', description: 'Room id (UUID).', format: 'uuid' })
  @ApiOkResponse({ description: 'Room soft-deleted.', type: RoomResponseDto })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Room belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No room with this id, or it is already soft-deleted.',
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
    return this.roomsService.softDelete(id, user);
  }
}
