import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  DiscoverySource,
  EducationLevel,
} from '../../../generated/prisma/client';

export class StudentResponseDto {
  @ApiProperty({ description: 'Student unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description:
      'Human-readable code generated as STU_<branchCode>_<4-digit branch-scoped sequence>, unique across the academy.',
    example: 'STU_CHL_0001',
  })
  studentCode!: string;

  @ApiProperty({
    description: 'Id of the branch this student is enrolled through.',
    format: 'uuid',
  })
  branchId!: string;

  @ApiProperty({ description: "Student's first name.", example: 'Sara' })
  firstName!: string;

  @ApiProperty({ description: "Student's last name.", example: 'Ben' })
  lastName!: string;

  @ApiProperty({ description: "Student's date of birth.", format: 'date-time' })
  dateOfBirth!: Date;

  @ApiProperty({
    description: "Student's home address.",
    example: 'Chlef, Algeria',
  })
  address!: string;

  @ApiPropertyOptional({
    description: "Student's own phone number.",
    nullable: true,
  })
  studentPhone!: string | null;

  @ApiPropertyOptional({
    description: "Guardian's contact phone number.",
    nullable: true,
  })
  guardianPhone!: string | null;

  @ApiPropertyOptional({
    description: 'Any medical condition relevant to enrollment.',
    nullable: true,
  })
  medicalCondition!: string | null;

  @ApiPropertyOptional({
    description: 'How the family discovered the academy.',
    enum: DiscoverySource,
    nullable: true,
  })
  discoverySource!: DiscoverySource | null;

  @ApiProperty({
    description: "Student's current education level.",
    enum: EducationLevel,
  })
  educationLevel!: EducationLevel;

  @ApiPropertyOptional({
    description: 'Free-text note about the student.',
    nullable: true,
  })
  note!: string | null;

  @ApiPropertyOptional({
    description: "Student's first name in French.",
    nullable: true,
  })
  frenchFirstName!: string | null;

  @ApiPropertyOptional({
    description: "Student's last name in French.",
    nullable: true,
  })
  frenchLastName!: string | null;

  @ApiProperty({
    description: 'Whether the student has been given a kit.',
    example: false,
  })
  hasKit!: boolean;

  @ApiProperty({
    description: 'Whether the student has taken the English test.',
    example: false,
  })
  testAnglais!: boolean;

  @ApiProperty({ description: 'Whether the student has a carte.', example: false })
  carte!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
