import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class ListGroupsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Filter by course term.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  courseTermId?: string;
}
