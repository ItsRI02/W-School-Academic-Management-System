import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const TEXT_MAX = 5000;

/**
 * The content of a weekly report. Every field is optional so a draft can be saved
 * half-written; POST …/submit is what requires the mandatory ones. There is no
 * teacherId here — the teacher always comes from the session.
 */
export class SaveWeeklyReportDto {
  // ------------------------------------------------ previous session
  @ApiPropertyOptional({
    description:
      'Date of the previous session (YYYY-MM-DD). Required to submit.',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  previousSessionDate?: string;

  @ApiPropertyOptional({
    description: 'What was actually taught. Required to submit.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  previousContent?: string;

  @ApiPropertyOptional({
    description: 'Goals of that session. Required to submit.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  previousGoals?: string;

  @ApiPropertyOptional({
    description: 'Progress achieved, 0–100 %. Required to submit.',
    minimum: 0,
    maximum: 100,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  previousProgress?: number;

  @ApiPropertyOptional({
    description: 'Problems, remarks or difficulties.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  previousProblems?: string;

  @ApiPropertyOptional({
    description: 'Additional notes.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  previousNotes?: string;

  // ------------------------------------------------ upcoming session
  @ApiPropertyOptional({
    description: 'Planned date of the next session (YYYY-MM-DD).',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  nextSessionDate?: string;

  @ApiPropertyOptional({
    description: 'What the teacher intends to teach next. Required to submit.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  nextContent?: string;

  @ApiPropertyOptional({
    description: 'Planned objectives. Required to submit.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  nextGoals?: string;

  @ApiPropertyOptional({
    description: 'Materials or preparation notes.',
    maxLength: TEXT_MAX,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TEXT_MAX)
  nextMaterials?: string;
}
