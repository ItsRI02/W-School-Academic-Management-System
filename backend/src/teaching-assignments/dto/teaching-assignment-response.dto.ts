import { ApiProperty } from '@nestjs/swagger';

export class TeachingAssignmentResponseDto {
  @ApiProperty({
    description: 'Teaching assignment unique identifier.',
    format: 'uuid',
  })
  id!: string;

  @ApiProperty({ description: 'Assigned teacher.', format: 'uuid' })
  teacherId!: string;

  @ApiProperty({ description: 'Subject being taught.', format: 'uuid' })
  subjectId!: string;

  @ApiProperty({ description: 'Group this assignment is for.', format: 'uuid' })
  groupId!: string;

  @ApiProperty({
    description: "Branch this assignment belongs to (derived from the group's branch).",
    format: 'uuid',
  })
  branchId!: string;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
