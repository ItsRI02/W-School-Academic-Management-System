import { ApiProperty } from '@nestjs/swagger';

export class CourseSubjectResponseDto {
  @ApiProperty({ description: 'Subject unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Subject name.', example: 'Grammar' })
  name!: string;

  @ApiProperty({
    description: 'Timestamp the subject was attached to this course.',
    format: 'date-time',
  })
  assignedAt!: Date;
}
