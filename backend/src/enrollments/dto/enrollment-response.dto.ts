import { ApiProperty } from '@nestjs/swagger';

import { EnrollmentStatus } from '../../../generated/prisma/client';

export class EnrollmentResponseDto {
  @ApiProperty({ description: 'Enrollment unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Enrolled student.', format: 'uuid' })
  studentId!: string;

  @ApiProperty({
    description: 'Course the enrollment belongs to (derived from the group).',
    format: 'uuid',
  })
  courseId!: string;

  @ApiProperty({
    description:
      'Course term the enrollment belongs to (derived from the group).',
    format: 'uuid',
  })
  courseTermId!: string;

  @ApiProperty({
    description: 'Group the student is assigned to.',
    format: 'uuid',
  })
  groupId!: string;

  @ApiProperty({
    description:
      'ACTIVE, COMPLETED, CANCELLED, or SUSPENDED. Only one ACTIVE enrollment per student per course is allowed.',
    enum: EnrollmentStatus,
  })
  status!: EnrollmentStatus;

  @ApiProperty({
    description: 'Timestamp the student was enrolled.',
    format: 'date-time',
  })
  enrolledAt!: Date;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
