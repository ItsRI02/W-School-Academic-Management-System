import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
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

export class CreateStudentDto {
  @ApiProperty({
    description: "Student's first name.",
    maxLength: 100,
    example: 'Sara',
  })
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty({
    description: "Student's last name.",
    maxLength: 100,
    example: 'Ben',
  })
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiProperty({
    description: 'Date of birth (ISO 8601 date string).',
    format: 'date',
    example: '2012-05-01',
  })
  @IsDateString()
  dateOfBirth!: string;

  @ApiProperty({
    description: "Student's home address.",
    maxLength: 255,
    example: 'Warsaw, Poland',
  })
  @IsString()
  @MaxLength(255)
  address!: string;

  @ApiPropertyOptional({
    description: "Student's own phone number, if any.",
    maxLength: 30,
    example: '0550000010',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  studentPhone?: string;

  @ApiPropertyOptional({
    description: "Guardian's contact phone number.",
    maxLength: 30,
    example: '0550000011',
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

  @ApiProperty({
    description: "Student's current education level.",
    enum: EducationLevel,
    example: EducationLevel.MIDDLE_2,
  })
  @IsEnum(EducationLevel)
  educationLevel!: EducationLevel;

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
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  hasKit?: boolean;

  @ApiPropertyOptional({
    description: 'Whether the student has taken the English test.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  testAnglais?: boolean;

  @ApiPropertyOptional({
    description: 'Whether the student has a carte.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  carte?: boolean;

  /** SUPER_ADMIN only: the branch where the student is registered. Ignored for ADMIN. */
  @ApiPropertyOptional({
    description:
      "Branch to register the student in. Required when the caller is SUPER_ADMIN, who has no default branch. Ignored when the caller is ADMIN — an ADMIN's own assigned branch is always used instead, regardless of this value.",
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;
}
