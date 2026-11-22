import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class CourseResponseDto {
  @ApiProperty({ description: 'Course unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'Course name, unique across the academy.',
    example: 'English A1',
  })
  name!: string;

  @ApiPropertyOptional({ description: 'Description.', nullable: true })
  description!: string | null;

  @ApiProperty({
    description: 'Whether the course is currently active.',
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
