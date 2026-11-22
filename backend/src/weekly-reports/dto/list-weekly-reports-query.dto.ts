import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import {
  Specialization,
  WeeklyReportStatus,
} from '../../../generated/prisma/client';

export class ListMyWeeklyReportsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  groupId?: string;

  @ApiPropertyOptional({ enum: WeeklyReportStatus })
  @IsOptional()
  @IsEnum(WeeklyReportStatus)
  status?: WeeklyReportStatus;

  @ApiPropertyOptional({
    description: 'Any day of the academy week (YYYY-MM-DD).',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  weekStart?: string;

  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

/**
 * Filters of the reviewer list. They only ever narrow the caller's own scope:
 * a manager's branch and specialization come from the database, not from here.
 */
export class ListWeeklyReportsQueryDto extends ListMyWeeklyReportsQueryDto {
  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  teacherId?: string;

  @ApiPropertyOptional({
    description:
      'SUPER_ADMIN only — a manager is always limited to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({ enum: Specialization })
  @IsOptional()
  @IsEnum(Specialization)
  specialization?: Specialization;

  @ApiPropertyOptional({
    description: 'Only late (true) or on-time (false) reports.',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : (value as unknown),
  )
  @IsBoolean()
  late?: boolean;

  @ApiPropertyOptional({
    description: 'Submitted on or after this day.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  submittedFrom?: string;

  @ApiPropertyOptional({
    description: 'Submitted on or before this day.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  submittedTo?: string;

  @ApiPropertyOptional({
    description: 'Matches teacher or group name.',
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class WeekQueryDto {
  @ApiPropertyOptional({
    description:
      'Any day of the academy week (YYYY-MM-DD). Defaults to the current week.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  weekStart?: string;

  @ApiPropertyOptional({
    description:
      'SUPER_ADMIN only — a manager is always limited to their own branch.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}
