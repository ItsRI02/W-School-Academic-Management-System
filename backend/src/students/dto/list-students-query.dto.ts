import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

import { EducationLevel } from '../../../generated/prisma/client';
import { PaginationQueryDto } from '../../common/dto/pagination-query.dto';

export class ListStudentsQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({
    description:
      'Filter by branch. SUPER_ADMIN only — ADMIN is always scoped to their own branch regardless of this value.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description:
      'Case-insensitive substring match against first name, last name, student code, student phone and ' +
      'guardian phone. Runs in the database, so it searches every student in scope rather than only the ' +
      'page the client happens to hold.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({
    description:
      'Filter by education level. Applied in the database alongside pagination, so the level filter ' +
      'narrows the whole list in scope rather than only the page the client currently holds.',
    enum: EducationLevel,
  })
  @IsOptional()
  @IsEnum(EducationLevel)
  educationLevel?: EducationLevel;
}
