import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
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
import { TeacherSelfService } from './teacher-self.service';
import { ObservationsService } from '../observations/observations.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { TEACHER_ROLES } from '../auth/roles.constants';
import { AuthUser } from '../auth/types/auth-user.type';
import { pdfLanguage, sendPdf } from '../pdf/pdf-response';
import { RecordsPdfService } from '../pdf/records-pdf.service';
import { CreateObservationDto } from '../observations/dto/create-observation.dto';
import { UpdateObservationDto } from '../observations/dto/update-observation.dto';
import { ListMyObservationsQueryDto } from '../observations/dto/list-my-observations-query.dto';
import {
  ObservationListResponseDto,
  ObservationResponseDto,
} from '../observations/dto/observation-response.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

const UNAUTHORIZED = {
  description: 'Missing, invalid, or expired access token.',
  type: ErrorResponseDto,
};
const NOT_A_TEACHER = {
  description: 'Caller is an ADMIN, or the linked teacher record is inactive.',
  type: ErrorResponseDto,
};
const NO_PROFILE = {
  description: 'No teacher record is linked to this account.',
  type: ErrorResponseDto,
};

// Registered before TeachersController (see TeachersModule) so "me" is never
// captured by that controller's ":id" routes.
//
// SUPER_ADMIN is listed because the role is allowed to hold a teacher profile
// too; one without a linked Teacher record simply gets 404 from these routes.
@ApiTags('Teacher Platform')
@ApiBearerAuth('access-token')
@Roles(...TEACHER_ROLES, UserRole.SUPER_ADMIN)
@Controller('teachers/me')
export class TeacherSelfController {
  constructor(
    private readonly teacherSelfService: TeacherSelfService,
    private readonly observationsService: ObservationsService,
    private readonly pdf: RecordsPdfService,
  ) {}

  @Get()
  @ApiOperation({
    summary: "Get the authenticated teacher's profile",
    description:
      'Name, login email, role, rank, score, branch, registered subjects and status of the teacher behind ' +
      'the access token. Never includes the password or its hash.',
  })
  @ApiOkResponse({ description: 'Teacher profile.' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse(NO_PROFILE)
  async getProfile(@CurrentUser() user: AuthUser) {
    return this.teacherSelfService.getProfile(user);
  }

  @Get('groups')
  @ApiOperation({
    summary: 'List the groups the authenticated teacher teaches',
    description:
      "Only groups the caller holds a live teaching assignment in. Each carries its course, the caller's " +
      'subjects and weekly slots in it, the active-student count, and its progress derived from the ' +
      "caller's observations under OBSERVATION_GROUP_PROGRESS_MODE (average by default; null before the " +
      'first one). Not paginated.',
  })
  @ApiOkResponse({ description: "The caller's groups." })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse(NO_PROFILE)
  async getGroups(@CurrentUser() user: AuthUser) {
    return this.teacherSelfService.getGroups(user);
  }

  @Get('schedule')
  @ApiOperation({
    summary: "Get the authenticated teacher's weekly timetable",
    description:
      'The recurring Schedule slots of the caller (dayOfWeek: 0 = Sunday .. 6 = Saturday), with group, ' +
      'subject and room. Not paginated.',
  })
  @ApiOkResponse({ description: "The caller's weekly slots." })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse(NO_PROFILE)
  async getSchedule(@CurrentUser() user: AuthUser) {
    return this.teacherSelfService.getSchedule(user);
  }

  @Get('dashboard')
  @ApiOperation({
    summary: "Get the authenticated teacher's dashboard figures",
    description:
      'Group count, scheduled sessions this week (the week starts on ACADEMY_WEEK_START_DAY, Saturday by ' +
      'default) and today, observation count and ' +
      'average progress, the next scheduled session, per-group progress, and the three latest observations. ' +
      'All computed on request — nothing is stored.',
  })
  @ApiOkResponse({ description: 'Dashboard figures.' })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse(NO_PROFILE)
  async getDashboard(@CurrentUser() user: AuthUser) {
    return this.teacherSelfService.getDashboard(user);
  }

  @Get('observations')
  @ApiOperation({
    summary: "List the authenticated teacher's own observations",
    description:
      'Paginated, newest first. Filter by groupId, dateFrom/dateTo, or year.',
  })
  @ApiOkResponse({ type: ObservationListResponseDto })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse(NO_PROFILE)
  async listObservations(
    @Query() query: ListMyObservationsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.observationsService.findMine(query, user);
  }

  @Post('observations')
  @ApiOperation({
    summary: 'Submit an observation for one of your own sessions',
    description:
      'The teacher is always the authenticated one — the body has no teacherId, and sending one is ' +
      'rejected. The group must be one the caller teaches. The observation is linked to a course session ' +
      'when courseSessionId is given (and verified), or automatically when exactly one scheduled session ' +
      'matches the caller, the group and the date.',
  })
  @ApiBody({ type: CreateObservationDto })
  @ApiCreatedResponse({ type: ObservationResponseDto })
  @ApiBadRequestResponse({
    description:
      'Validation failed, the session was cancelled, or the date does not match the session.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse({
    description:
      'Caller does not teach this group, or the session belongs to another teacher or group.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description:
      'No linked teacher record, or the course session does not exist.',
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'The caller already submitted an observation for this session.',
    type: ErrorResponseDto,
  })
  async createObservation(
    @Body() dto: CreateObservationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.observationsService.create(dto, user);
  }

  @Get('observations/:id')
  @ApiOperation({
    summary: 'Get one of your own observations',
    description:
      "Another teacher's observation answers 404, exactly like one that does not exist.",
  })
  @ApiParam({
    name: 'id',
    description: 'Observation id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: ObservationResponseDto })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse({
    description: "No such observation among the caller's own.",
    type: ErrorResponseDto,
  })
  async getObservation(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.observationsService.findOneMine(id, user);
  }

  @Patch('observations/:id')
  @ApiOperation({
    summary: 'Update one of your own observations',
    description:
      'Only the fields sent are changed. The group cannot be changed. Changing the date re-resolves the ' +
      'linked course session.',
  })
  @ApiParam({
    name: 'id',
    description: 'Observation id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: UpdateObservationDto })
  @ApiOkResponse({ type: ObservationResponseDto })
  @ApiBadRequestResponse({
    description: 'Validation failed.',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse(UNAUTHORIZED)
  @ApiForbiddenResponse(NOT_A_TEACHER)
  @ApiNotFoundResponse({
    description: "No such observation among the caller's own.",
    type: ErrorResponseDto,
  })
  @ApiConflictResponse({
    description:
      'The caller already has another observation for the resolved session.',
    type: ErrorResponseDto,
  })
  async updateObservation(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateObservationDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.observationsService.updateMine(id, dto, user);
  }

  @Get('observations/:id/pdf')
  @ApiOperation({
    summary: 'One of your own observations as an A4 PDF',
    description:
      "Another teacher's observation answers 404. `?lang=en` for English labels; Arabic by default.",
  })
  @ApiParam({
    name: 'id',
    description: 'Observation id (UUID).',
    format: 'uuid',
  })
  async observationPdf(
    @Param('id', ParseUUIDPipe) id: string,
    @Query('lang') lang: string | undefined,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const row = await this.observationsService.printMine(id, user);
    const pdf = await this.pdf.observations([row], pdfLanguage(lang));
    sendPdf(res, pdf, `observation-${row.date}-${id.slice(0, 8)}`);
  }

  @Get('groups/:groupId/progress/pdf')
  @ApiOperation({
    summary: 'The progress record of one of your own groups as an A4 PDF',
    description:
      'The progress figure shown on the group card and your observations it is computed from. ' +
      'A group you do not teach answers 403.',
  })
  @ApiParam({
    name: 'groupId',
    description: 'Group id (UUID).',
    format: 'uuid',
  })
  async groupProgressPdf(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query('lang') lang: string | undefined,
    @CurrentUser() user: AuthUser,
    @Res() res: Response,
  ) {
    const data = await this.observationsService.printGroupProgressMine(
      groupId,
      user,
    );
    const pdf = await this.pdf.groupProgress(data, pdfLanguage(lang));
    sendPdf(res, pdf, `group-progress-${groupId.slice(0, 8)}`);
  }
}
