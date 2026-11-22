import { ApiProperty } from '@nestjs/swagger';

import { CourseSessionStatus } from '../../../generated/prisma/client';

export class CourseSessionResponseDto {
  @ApiProperty({
    description: 'CourseSession unique identifier.',
    format: 'uuid',
  })
  id!: string;

  @ApiProperty({ description: 'Group this occurrence is for.', format: 'uuid' })
  groupId!: string;

  @ApiProperty({
    description: 'Teacher+subject+group assignment this occurrence is for.',
    format: 'uuid',
  })
  teachingAssignmentId!: string;

  @ApiProperty({
    description: 'Room used for this occurrence.',
    format: 'uuid',
  })
  roomId!: string;

  @ApiProperty({
    description: 'Calendar date of the occurrence.',
    format: 'date',
  })
  date!: Date;

  @ApiProperty({
    description: '24-hour start time, "HH:mm".',
    example: '09:00',
  })
  startTime!: string;

  @ApiProperty({ description: '24-hour end time, "HH:mm".', example: '10:30' })
  endTime!: string;

  @ApiProperty({
    description: 'SCHEDULED or CANCELLED.',
    enum: CourseSessionStatus,
  })
  status!: CourseSessionStatus;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
