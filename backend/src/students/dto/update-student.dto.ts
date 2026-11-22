import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import {
  DiscoverySource,
  EducationLevel,
} from '../../../generated/prisma/client';

export class UpdateStudentDto {
  @ApiPropertyOptional({ description: "Student's first name.", maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ description: "Student's last name.", maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({
    description: 'Date of birth (ISO 8601 date string).',
    format: 'date',
  })
  @IsOptional()
  @IsDateString()
  dateOfBirth?: string;

  @ApiPropertyOptional({
    description: "Student's home address.",
    maxLength: 255,
  })
  @IsOptional()
  @IsString()
  @MaxLength(255)
  address?: string;

  @ApiPropertyOptional({
    description: "Student's own phone number.",
    maxLength: 30,
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  studentPhone?: string;

  @ApiPropertyOptional({
    description: "Guardian's contact phone number.",
    maxLength: 30,
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  guardianPhone?: string;

  @ApiPropertyOptional({
    description: 'Any medical condition relevant to enrollment.',
    maxLength: 500,
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  medicalCondition?: string;

  @ApiPropertyOptional({
    description: 'How the family discovered the academy.',
    enum: DiscoverySource,
  })
  @IsOptional()
  @IsEnum(DiscoverySource)
  discoverySource?: DiscoverySource;

  @ApiPropertyOptional({
    description: "Student's current education level.",
    enum: EducationLevel,
  })
  @IsOptional()
  @IsEnum(EducationLevel)
  educationLevel?: EducationLevel;

  @ApiPropertyOptional({
    description: 'Free-text note about the student.',
    maxLength: 1000,
  })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @ApiPropertyOptional({
    description: "Student's first name in French.",
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  frenchFirstName?: string;

  @ApiPropertyOptional({
    description: "Student's last name in French.",
    maxLength: 100,
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  frenchLastName?: string;

  @ApiPropertyOptional({
    description: 'Whether the student has been given a kit.',
  })
  @IsOptional()
  @IsBoolean()
  hasKit?: boolean;

  @ApiPropertyOptional({
    description: 'Whether the student has taken the English test.',
  })
  @IsOptional()
  @IsBoolean()
  testAnglais?: boolean;

  @ApiPropertyOptional({
    description: 'Whether the student has a carte.',
  })
  @IsOptional()
  @IsBoolean()
  carte?: boolean;
}
