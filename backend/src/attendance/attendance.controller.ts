import {
  Body,
  Controller,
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

import { AttendanceService } from './attendance.service';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AuthUser } from '../auth/types/auth-user.type';
import { CheckInDto } from './dto/check-in.dto';
import { CancelAttendanceDto } from './dto/cancel-attendance.dto';
import { ListStudentAttendanceQueryDto } from './dto/list-attendance-query.dto';
import { CheckInResponseDto } from './dto/check-in-response.dto';
import { AttendanceResponseDto } from './dto/attendance-response.dto';
import { AttendanceListResponseDto } from './dto/attendance-list-response.dto';
import { MarkAttendanceDto } from './dto/mark-attendance.dto';
import { UpdateAttendanceNoteDto } from './dto/update-attendance-note.dto';
import { TodayGroupsQueryDto } from './dto/today-groups-query.dto';
import { GroupAttendanceHistoryQueryDto } from './dto/group-attendance-history-query.dto';
import { ErrorResponseDto } from '../common/dto/error-response.dto';

@ApiTags('Attendance')
@ApiBearerAuth('access-token')
@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @Post('check-in')
  @ApiOperation({
    summary: "Daily barcode check-in — student's arrival at the academy",
    description:
      'Requires a valid access token; ADMIN may only check in a student from their own branch, SUPER_ADMIN ' +
      'may check in any student. Identifies the student by studentCode (the barcode), then picks a single ' +
      "target course session among today's SCHEDULED (not cancelled), non-deleted sessions for the " +
      "student's actively-enrolled groups: the currently in-progress session if one exists, otherwise the " +
      'soonest session that has not started yet. A session is only excluded once it has ended — check-in ' +
      'before the start time is allowed. Creates a PRESENT record for that one session if it does not ' +
      "already have one; other groups' sessions are never touched by the same scan. Idempotent: repeated " +
      'scans on the same day never create duplicate records (enforced by a database uniqueness constraint ' +
      "on student+session, applied via an atomic 'insert ... on conflict do nothing', so concurrent scans " +
      "are safe). The returned record's wasCreated flag is false when that session already had a record " +
      'before this call.',
  })
  @ApiBody({ type: CheckInDto })
  @ApiCreatedResponse({
    description:
      'Check-in processed. records is empty if the student has no applicable sessions today.',
    type: CheckInResponseDto,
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
      'No student with this studentCode, or it has been soft-deleted.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async checkIn(@Body() dto: CheckInDto, @CurrentUser() user: AuthUser) {
    return this.attendanceService.checkIn(dto, user);
  }

  @Get('groups/today')
  @ApiOperation({
    summary:
      "Groups with a session scheduled today — the Attendance page's landing list",
    description:
      'Requires a valid access token. Returns one row per (group, session) with a SCHEDULED, non-deleted ' +
      'session today, enriched with course, teacher, and room. Groups with no session today are omitted. ' +
      'ADMIN always sees only their own branch; SUPER_ADMIN sees every branch unless branchId is given.',
  })
  @ApiOkResponse({
    description: "Today's groups/sessions, ordered by start time.",
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async getTodayGroups(
    @Query() query: TodayGroupsQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.getTodayGroups(query, user);
  }

  @Post('mark')
  @ApiOperation({
    summary: 'Manually mark one student PRESENT or ABSENT for one session',
    description:
      'Requires a valid access token. ADMIN may only mark a session in their own branch; SUPER_ADMIN may ' +
      "mark any session. The student must be actively enrolled in the session's group. Scoped strictly to " +
      "this courseSessionId + studentId pair — never affects the student's other groups/sessions. " +
      'Idempotent: re-marking the same status with no note change makes no write.',
  })
  @ApiBody({ type: MarkAttendanceDto })
  @ApiOkResponse({
    description:
      'Attendance record for this student+session, and whether it was newly created.',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Session belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description:
      'No session with this id, or the student is not actively enrolled in its group.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async markAttendance(
    @Body() dto: MarkAttendanceDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.markAttendance(dto, user);
  }

  @Get('students/:studentId')
  @ApiOperation({
    summary: "View a student's attendance history",
    description:
      'Requires a valid access token. SUPER_ADMIN may view any student. ADMIN may only view a student in ' +
      'their own branch. Filterable by date, dateFrom/dateTo, courseId, groupId, and/or status. Paginated, ' +
      'most recent first.',
  })
  @ApiParam({
    name: 'studentId',
    description: 'Student id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: AttendanceListResponseDto })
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
  async listForStudent(
    @Param('studentId', ParseUUIDPipe) studentId: string,
    @Query() query: ListStudentAttendanceQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.listForStudent(studentId, query, user);
  }

  @Get('sessions/:sessionId')
  @ApiOperation({
    summary: 'View attendance for everyone in a course session',
    description:
      'Requires a valid access token. SUPER_ADMIN may view any session. ADMIN may only view a session in their own branch.',
  })
  @ApiParam({
    name: 'sessionId',
    description: 'CourseSession id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({ type: AttendanceResponseDto, isArray: true })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Session belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No session with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async listForSession(
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.listForSession(sessionId, user);
  }

  @Get('sessions/:sessionId/roster')
  @ApiOperation({
    summary:
      'Full student roster for a session, with PRESENT/ABSENT status and notes',
    description:
      'Requires a valid access token. SUPER_ADMIN may view any session. ADMIN may only view a session in ' +
      'their own branch. Unlike GET /attendance/sessions/:sessionId (which only lists existing attendance ' +
      "rows), this returns every actively-enrolled student in the session's group, whether or not they " +
      'have an attendance record yet — the shape the group attendance management table renders directly.',
  })
  @ApiParam({
    name: 'sessionId',
    description: 'CourseSession id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Session details plus the full student roster.',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Session belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No session with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async getSessionRoster(
    @Param('sessionId', ParseUUIDPipe) sessionId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.getSessionRoster(sessionId, user);
  }

  @Get('groups/:groupId/history')
  @ApiOperation({
    summary: 'Attendance history matrix (student x session date) for a group',
    description:
      'Requires a valid access token. SUPER_ADMIN may view any group. ADMIN may only view a group in their ' +
      'own branch. Returns the most recent non-deleted sessions (default 20, newest first internally but ' +
      'returned oldest-to-newest for left-to-right reading) and, for every actively-enrolled student, the ' +
      'attendance status and note for each of those sessions. This is a historical view: a CANCELLED ' +
      'session is still listed, because cancelling a session never removes the attendance already ' +
      'recorded against it.',
  })
  @ApiParam({
    name: 'groupId',
    description: 'Group id (UUID).',
    format: 'uuid',
  })
  @ApiOkResponse({
    description: 'Group, session columns, and per-student attendance records.',
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Group belongs to a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No group with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async getGroupHistory(
    @Param('groupId', ParseUUIDPipe) groupId: string,
    @Query() query: GroupAttendanceHistoryQueryDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.getGroupHistory(groupId, query, user);
  }

  @Patch(':attendanceId/note')
  @ApiOperation({
    summary: 'Add or edit the note on an attendance record',
    description:
      'Requires a valid access token. SUPER_ADMIN may edit any record. ADMIN may only edit a record for a ' +
      'student in their own branch. The note belongs to this specific student+group+session attendance ' +
      'record, never to the student globally.',
  })
  @ApiParam({
    name: 'attendanceId',
    description: 'Attendance record id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: UpdateAttendanceNoteDto })
  @ApiOkResponse({
    description: 'Attendance record with the updated note.',
    type: AttendanceResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Record belongs to a student in a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No attendance record with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async updateNote(
    @Param('attendanceId', ParseUUIDPipe) attendanceId: string,
    @Body() dto: UpdateAttendanceNoteDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.updateNote(attendanceId, dto, user);
  }

  @Patch(':attendanceId/cancel')
  @ApiOperation({
    summary: 'Cancel/correct an attendance record',
    description:
      'Requires a valid access token. SUPER_ADMIN may cancel any record. ADMIN may only cancel a record for ' +
      'a student in their own branch. Never deletes the record — sets status to CANCELLED and preserves ' +
      'the original PRESENT history alongside cancellation audit fields (who, when, and an optional reason).',
  })
  @ApiParam({
    name: 'attendanceId',
    description: 'Attendance record id (UUID).',
    format: 'uuid',
  })
  @ApiBody({ type: CancelAttendanceDto })
  @ApiOkResponse({
    description: 'Attendance record cancelled.',
    type: AttendanceResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing, invalid, or expired access token.',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Record belongs to a student in a different branch.',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'No attendance record with this id.',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'Default global rate limit exceeded (100 requests/minute).',
    type: ErrorResponseDto,
  })
  async cancel(
    @Param('attendanceId', ParseUUIDPipe) attendanceId: string,
    @Body() dto: CancelAttendanceDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.attendanceService.cancel(attendanceId, dto, user);
  }
}
