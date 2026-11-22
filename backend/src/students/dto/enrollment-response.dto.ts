import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { EnrollmentStatus } from '../../../generated/prisma/client';

export class EnrollmentResponseDto {
  @ApiProperty({ description: 'Enrollment unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Id of the enrolled student.', format: 'uuid' })
  studentId!: string;

  @ApiProperty({
    description: 'Id of the course session the student is enrolled in.',
    format: 'uuid',
  })
  courseSessionId!: string;

  @ApiPropertyOptional({
    description:
      'Id of the group within the course session, if the student has been assigned one.',
    format: 'uuid',
    nullable: true,
  })
  groupId!: string | null;

  @ApiProperty({
    description: 'Current status of the enrollment.',
    enum: EnrollmentStatus,
    example: EnrollmentStatus.ACTIVE,
  })
  status!: EnrollmentStatus;

  @ApiProperty({
    description: 'Timestamp the enrollment was created.',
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
