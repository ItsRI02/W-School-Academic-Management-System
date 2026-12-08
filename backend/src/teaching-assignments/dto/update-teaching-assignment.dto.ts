import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class UpdateTeachingAssignmentDto {
  @ApiPropertyOptional({
    description: 'New teacher for this assignment. Must belong to the same branch as the group and be active.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  teacherId?: string;

  @ApiPropertyOptional({
    description: 'New subject for this assignment. Must be active.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  subjectId?: string;

  // Intentionally no groupId: the group is fixed after creation (same principle as Schedule
  // with teachingAssignmentId: delete and recreate rather than change the anchor).
}
