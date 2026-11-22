import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import { Transform } from 'class-transformer';

import { Specialization } from '../../../generated/prisma/client';

export class CreateCourseDto {
  @ApiProperty({
    description: 'Unique course name.',
    maxLength: 150,
    example: 'English A1',
  })
  // Trimmed first, so a name of only spaces is as empty as no name at all.
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() : (value as unknown),
  )
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({
    description: 'Optional description.',
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @ApiPropertyOptional({
    description: 'Whether the course is active on creation.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'The specializations the course belongs to — any combination of CODING, ROBOTICS and LANGUAGES. ' +
      "Each one lets the matching specialization manager follow the course's groups, observations and " +
      'weekly reports. An empty list means no specialization: SUPER_ADMIN and PEDAGOGIES only.' +
      ' Defaults to an empty list.',
    enum: Specialization,
    isArray: true,
    example: ['CODING', 'ROBOTICS'],
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(Object.keys(Specialization).length)
  @IsEnum(Specialization, { each: true })
  specializations?: Specialization[];
}
