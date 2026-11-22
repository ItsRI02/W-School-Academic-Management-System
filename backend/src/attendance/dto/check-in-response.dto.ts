import { ApiProperty } from '@nestjs/swagger';

import { AttendanceStatus } from '../../../generated/prisma/client';

export class CheckInStudentDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'STU_CHL_0001' })
  studentCode!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;
}

export class CheckInRecordDto {
  @ApiProperty({ description: 'Attendance record id.', format: 'uuid' })
  attendanceId!: string;

  @ApiProperty({
    description: 'CourseSession this record is for.',
    format: 'uuid',
  })
  courseSessionId!: string;

  @ApiProperty({
    description: 'Group this session belongs to.',
    format: 'uuid',
  })
  groupId!: string;

  @ApiProperty({ enum: AttendanceStatus })
  status!: AttendanceStatus;

  @ApiProperty({
    description: '24-hour start time of the session, "HH:mm".',
    example: '09:00',
  })
  startTime!: string;

  @ApiProperty({
    description: '24-hour end time of the session, "HH:mm".',
    example: '10:30',
  })
  endTime!: string;

  @ApiProperty({
    description:
      'False if this session already had an attendance record before this scan (idempotent replay).',
  })
  wasCreated!: boolean;
}

export class CheckInSessionTodayDto {
  @ApiProperty({ description: 'Group this session belongs to.', format: 'uuid' })
  groupId!: string;

  @ApiProperty({ description: 'Group name.' })
  groupName!: string;

  @ApiProperty({ description: 'CourseSession id.', format: 'uuid' })
  courseSessionId!: string;

  @ApiProperty({ description: '24-hour start time, "HH:mm".', example: '17:00' })
  startTime!: string;

  @ApiProperty({ description: '24-hour end time, "HH:mm".', example: '19:00' })
  endTime!: string;

  @ApiProperty({
    description:
      'True if this session has not started yet; false if it already ended today.',
  })
  upcoming!: boolean;
}

export class CheckInResponseDto {
  @ApiProperty({ type: CheckInStudentDto })
  student!: CheckInStudentDto;

  @ApiProperty({
    description: 'Calendar date the check-in applies to.',
    format: 'date',
  })
  date!: Date;

  @ApiProperty({
    description:
      "One entry per applicable course session found for the student's active groups today.",
    type: [CheckInRecordDto],
  })
  records!: CheckInRecordDto[];

  @ApiProperty({
    description:
      'NO_SESSION_TODAY: nothing scheduled today for this student. SESSION_ENDED: a session existed ' +
      "today (see sessionsToday) but it — and every other of today's sessions — has already ended; " +
      'pre-session (not yet started) sessions are eligible for check-in and never produce this state. ' +
      'PRESENT_RECORDED: a new PRESENT record was just created for the selected session (the ' +
      'currently-active one, or the soonest upcoming one if none is active yet). ALREADY_PRESENT: ' +
      'that selected session already had a record before this scan.',
    enum: ['NO_SESSION_TODAY', 'SESSION_ENDED', 'PRESENT_RECORDED', 'ALREADY_PRESENT'],
  })
  state!: 'NO_SESSION_TODAY' | 'SESSION_ENDED' | 'PRESENT_RECORDED' | 'ALREADY_PRESENT';

  @ApiProperty({
    description:
      'Only populated when state is SESSION_ENDED: the session(s) that ended, so the caller can say ' +
      '*when* rather than falsely claiming there is no class today.',
    type: [CheckInSessionTodayDto],
  })
  sessionsToday!: CheckInSessionTodayDto[];
}
