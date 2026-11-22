import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsDateString, IsOptional, IsString } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class ListCourseSessionsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description: 'Filter to an exact calendar date.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  date?: string;

  @ApiPropertyOptional({
    description: 'Filter to sessions on or after this date.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  dateFrom?: string;

  @ApiPropertyOptional({
    description: 'Filter to sessions on or before this date.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  dateTo?: string;

  @ApiPropertyOptional({
    description: "Filter by course (derived from the group's term).",
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  courseId?: string;

  @ApiPropertyOptional({ description: 'Filter by group.', format: 'uuid' })
  @IsOptional()
  @IsString()
  groupId?: string;

  @ApiPropertyOptional({ description: 'Filter by teacher.', format: 'uuid' })
  @IsOptional()
  @IsString()
  teacherId?: string;

  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;
}
