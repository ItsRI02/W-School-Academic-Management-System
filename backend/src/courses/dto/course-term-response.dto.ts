import { ApiProperty } from '@nestjs/swagger';

export class CourseTermResponseDto {
  @ApiProperty({ description: 'CourseTerm unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Course this term belongs to.', format: 'uuid' })
  courseId!: string;

  @ApiProperty({ description: 'Term name.', example: 'Fall 2026' })
  name!: string;

  @ApiProperty({ description: 'Term start date.', format: 'date-time' })
  startDate!: Date;

  @ApiProperty({ description: 'Term end date.', format: 'date-time' })
  endDate!: Date;

  @ApiProperty({
    description: 'Whether the term is currently active.',
    example: true,
  })
  isActive!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
