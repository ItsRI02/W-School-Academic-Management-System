import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class ReviewWeeklyReportDto {
  @ApiPropertyOptional({
    description: 'Optional remark for the teacher.',
    maxLength: 2000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string;
}

export class ReturnWeeklyReportDto {
  @ApiProperty({
    description: 'What the teacher must correct.',
    maxLength: 2000,
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  note!: string;
}
