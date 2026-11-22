import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class ListTeachingAssignmentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ description: 'Filter by group.', format: 'uuid' })
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiPropertyOptional({ description: 'Filter by teacher.', format: 'uuid' })
  @IsOptional()
  @IsString()
  teacherId?: string;

  @ApiPropertyOptional({ description: 'Filter by subject.', format: 'uuid' })
  @IsOptional()
  @IsString()
  subjectId?: string;

  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;
}
