import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsUUID } from 'class-validator';

import { SaveWeeklyReportDto } from './save-weekly-report.dto';

export class CreateWeeklyReportDto extends SaveWeeklyReportDto {
  @ApiProperty({
    description: 'A group the authenticated teacher teaches.',
    format: 'uuid',
  })
  @IsUUID()
  groupId!: string;

  @ApiProperty({
    description: 'The subject the teacher teaches in that group.',
    format: 'uuid',
  })
  @IsUUID()
  subjectId!: string;

  @ApiPropertyOptional({
    description:
      'Any day of the academy week the report is for (YYYY-MM-DD). Defaults to the current week; a future week is refused.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  weekStart?: string;

  @ApiPropertyOptional({
    description: 'Submit immediately instead of saving a draft.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}
