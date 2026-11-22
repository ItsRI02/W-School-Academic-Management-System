import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class TodayGroupsQueryDto {
  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch. If omitted, SUPER_ADMIN sees every branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;
}
