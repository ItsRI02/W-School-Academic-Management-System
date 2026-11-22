import { ApiProperty } from '@nestjs/swagger';

export class ScheduleResponseDto {
  @ApiProperty({ description: 'Schedule unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'Group this recurring slot is for.',
    format: 'uuid',
  })
  groupId!: string;

  @ApiProperty({
    description: 'Teacher+subject+group assignment this recurring slot is for.',
    format: 'uuid',
  })
  teachingAssignmentId!: string;

  @ApiProperty({
    description: 'Room this recurring slot uses.',
    format: 'uuid',
  })
  roomId!: string;

  @ApiProperty({
    description: 'Day of week: 0 = Sunday .. 6 = Saturday.',
    example: 1,
  })
  dayOfWeek!: number;

  @ApiProperty({
    description: '24-hour start time, "HH:mm".',
    example: '09:00',
  })
  startTime!: string;

  @ApiProperty({ description: '24-hour end time, "HH:mm".', example: '10:30' })
  endTime!: string;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
