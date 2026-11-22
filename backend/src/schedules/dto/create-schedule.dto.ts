import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsString, IsUUID, Matches, Max, Min } from 'class-validator';

const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export class CreateScheduleDto {
  @ApiProperty({
    description:
      'The teacher+subject+group assignment this recurring slot is for. The group is derived from it — ' +
      'there is no separate groupId field, so a caller cannot submit a mismatched group/assignment pair.',
    format: 'uuid',
  })
  @IsUUID()
  teachingAssignmentId!: string;

  @ApiProperty({
    description: 'Room this recurring slot uses.',
    format: 'uuid',
  })
  @IsUUID()
  roomId!: string;

  @ApiProperty({
    description: 'Day of week: 0 = Sunday .. 6 = Saturday.',
    minimum: 0,
    maximum: 6,
    example: 1,
  })
  @IsInt()
  @Min(0)
  @Max(6)
  dayOfWeek!: number;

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
