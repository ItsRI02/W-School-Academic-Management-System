import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class ListRoomsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;
}
