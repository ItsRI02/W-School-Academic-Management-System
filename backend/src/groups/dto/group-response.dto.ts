import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class GroupResponseDto {
  @ApiProperty({ description: 'Group unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'CourseTerm this group runs under.',
    format: 'uuid',
  })
  courseTermId!: string;

  @ApiProperty({ description: 'Branch this group belongs to.', format: 'uuid' })
  branchId!: string;

  @ApiProperty({ description: 'Group name.', example: 'Group A' })
  name!: string;

  @ApiPropertyOptional({
    description: 'Maximum number of students. Null means unlimited.',
    nullable: true,
    example: 20,
  })
  capacity!: number | null;

  @ApiProperty({
    description: 'Whether the group is currently active.',
    example: true,
  })
  isActive!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiPropertyOptional({
    description:
      'Authoritative count of active, non-deleted students currently enrolled in this group. Returned by the group list endpoint.',
    example: 8,
  })
  activeStudentCount?: number;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
