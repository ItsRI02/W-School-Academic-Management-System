import { ApiProperty } from '@nestjs/swagger';

export class SubjectCourseResponseDto {
  @ApiProperty({ description: 'Course unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Course name.', example: 'English A1' })
  name!: string;

  @ApiProperty({
    description: 'Timestamp the subject was attached to this course.',
    format: 'date-time',
  })
  assignedAt!: Date;
}
