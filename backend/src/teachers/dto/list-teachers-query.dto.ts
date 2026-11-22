import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class ListTeachersQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch regardless of this value.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;
}
