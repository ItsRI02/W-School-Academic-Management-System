import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SubjectResponseDto {
  @ApiProperty({ description: 'Subject unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'Subject name, unique across the academy.',
    example: 'Grammar',
  })
  name!: string;

  @ApiPropertyOptional({ description: 'Description.', nullable: true })
  description!: string | null;

  @ApiProperty({
    description: 'Whether the subject is currently active.',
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
