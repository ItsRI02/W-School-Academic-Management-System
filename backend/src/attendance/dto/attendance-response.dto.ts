import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { AttendanceStatus } from '../../../generated/prisma/client';

export class AttendanceResponseDto {
  @ApiProperty({
    description: 'Attendance record unique identifier.',
    format: 'uuid',
  })
  id!: string;

  @ApiProperty({
    description: 'Student this record belongs to.',
    format: 'uuid',
  })
  studentId!: string;

  @ApiProperty({
    description: "Student's active enrollment this record is tied to.",
    format: 'uuid',
  })
  enrollmentId!: string;

  @ApiProperty({
    description: 'CourseSession this record is for.',
    format: 'uuid',
  })
  courseSessionId!: string;

  @ApiProperty({
    description:
      'PRESENT, ABSENT, LATE, EXCUSED, or CANCELLED. Historical records are never deleted.',
    enum: AttendanceStatus,
  })
  status!: AttendanceStatus;

  @ApiPropertyOptional({ description: 'Optional note.', nullable: true })
  note!: string | null;

  @ApiPropertyOptional({
    description: 'Timestamp the record was cancelled, if applicable.',
    nullable: true,
    format: 'date-time',
  })
  cancelledAt!: Date | null;

  @ApiPropertyOptional({
    description: 'User who cancelled the record, if applicable.',
    nullable: true,
    format: 'uuid',
  })
  cancelledById!: string | null;

  @ApiPropertyOptional({
    description: 'Optional cancellation reason.',
    nullable: true,
  })
  cancellationReason!: string | null;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
