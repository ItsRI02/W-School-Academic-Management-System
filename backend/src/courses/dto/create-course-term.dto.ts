import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

export class CreateCourseTermDto {
  @ApiProperty({
    description: 'Term name.',
    maxLength: 100,
    example: 'Fall 2026',
  })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: 'Term start date (ISO 8601).',
    format: 'date',
    example: '2026-09-01',
  })
  @IsDateString()
  startDate!: string;

  @ApiProperty({
    description: 'Term end date (ISO 8601). Must be after startDate.',
    format: 'date',
    example: '2026-12-15',
  })
  @IsDateString()
  endDate!: string;

  @ApiPropertyOptional({
    description: 'Whether the term is active on creation.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
