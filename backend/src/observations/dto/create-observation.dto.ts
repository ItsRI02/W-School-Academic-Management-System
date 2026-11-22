import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

// No teacherId here on purpose: the teacher is always the authenticated one.
// With forbidNonWhitelisted, a body that carries teacherId is rejected with 400.
export class CreateObservationDto {
  @ApiProperty({
    description: 'Calendar date of the session being reported on.',
    format: 'date',
    example: '2026-09-28',
  })
  @IsDateString({ strict: true })
  date!: string;

  @ApiProperty({
    description:
      'Group the session was taught to. Must be a group the caller teaches.',
    format: 'uuid',
  })
  @IsUUID()
  groupId!: string;

  @ApiPropertyOptional({
    description:
      'Course session being reported on. Optional: when omitted, the observation is linked ' +
      'automatically if the caller has exactly one scheduled session with this group on this date. ' +
      'When provided, it must belong to the caller and this group, and its date must match.',
    format: 'uuid',
  })
  @IsOptional()
  @IsUUID()
  courseSessionId?: string;

  @ApiProperty({
    description: 'What the session was meant to achieve.',
    maxLength: 2000,
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  goals!: string;

  @ApiProperty({ description: 'What was actually covered.', maxLength: 5000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  content!: string;

  @ApiPropertyOptional({ description: 'Problems or remarks.', maxLength: 5000 })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(5000)
  problems?: string;

  @ApiProperty({
    description: "Percentage of the session's goals that were achieved.",
    minimum: 0,
    maximum: 100,
    example: 80,
  })
  @IsInt()
  @Min(0)
  @Max(100)
  progress!: number;
}
