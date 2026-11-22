import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

import { ListMyObservationsQueryDto } from './list-my-observations-query.dto';

export class ListObservationsQueryDto extends ListMyObservationsQueryDto {
  @ApiPropertyOptional({ description: 'Filter by teacher.', format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teacherId?: string;

  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — manager roles are always scoped to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description:
      'Case-insensitive match on teacher first/last name or group name.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
