import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class MarkAttendanceDto {
  @ApiProperty({
    description: 'CourseSession to mark attendance for.',
    format: 'uuid',
  })
  @IsUUID()
  courseSessionId!: string;

  @ApiProperty({
    description:
      "Student to mark. Must be actively enrolled in the session's group.",
    format: 'uuid',
  })
  @IsUUID()
  studentId!: string;

  @ApiProperty({
    description: 'Manual attendance status.',
    enum: ['PRESENT', 'ABSENT'],
  })
  @IsIn(['PRESENT', 'ABSENT'])
  status!: 'PRESENT' | 'ABSENT';

  @ApiPropertyOptional({
    description: 'Optional note to set alongside the status.',
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}
