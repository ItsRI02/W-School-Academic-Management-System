import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
} from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateCourseSessionDto {
  @ApiPropertyOptional({
    description:
      'The teacher+subject+group assignment this occurrence is for. The group (and, through it, the ' +
      'course) is derived from it. Supply this OR the teacherId/subjectId/groupId triple below, never both.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  teachingAssignmentId?: string;

  @ApiPropertyOptional({
    description:
      'Teacher for this occurrence. Supply together with subjectId and groupId instead of ' +
      'teachingAssignmentId, and the server finds or creates the matching assignment in the same ' +
      'transaction as the session — so a failed session creation never leaves a stray assignment behind. ' +
      'The teacher must already belong to the group and must be registered to teach the subject.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  teacherId?: string;

  @ApiPropertyOptional({
    description:
      "Subject for this occurrence. Must be one of the teacher's registered subjects (TeacherSubject).",
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  subjectId?: string;

  @ApiPropertyOptional({
    description: 'Group this occurrence belongs to.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  groupId?: string;

  @ApiProperty({
    description: 'Room used for this occurrence.',
    format: 'uuid',
  })
  @IsUUID()
  roomId!: string;

  @ApiProperty({
    description: 'Calendar date of the occurrence (ISO 8601 date).',
    format: 'date',
    example: '2026-09-10',
  })
  @IsDateString()
  date!: string;

  @ApiProperty({
    description: '24-hour start time, "HH:mm".',
    example: '09:00',
    pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
  })
  @IsString()
  @Matches(TIME_PATTERN, {
    message: 'startTime must be in HH:mm 24-hour format',
  })
  startTime!: string;

  @ApiProperty({
    description: '24-hour end time, "HH:mm". Must be after startTime.',
    example: '10:30',
    pattern: '^([01]\\d|2[0-3]):[0-5]\\d$',
  })
  @IsString()
  @Matches(TIME_PATTERN, { message: 'endTime must be in HH:mm 24-hour format' })
  endTime!: string;
}
