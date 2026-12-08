import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BranchResponseDto {
  @ApiProperty({ description: 'Branch unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({
    description: 'Branch display name (unique across the academy).',
    example: 'Warsaw Branch',
  })
  name!: string;

  @ApiProperty({
    description: 'Physical address of the branch.',
    example: 'Warsaw, Poland',
  })
  address!: string;

  @ApiPropertyOptional({
    description: 'Contact phone number.',
    nullable: true,
    example: '0550000001',
  })
  phone!: string | null;

  @ApiProperty({
    description:
      'Short unique branch code, used as part of generated student codes (e.g. STU_WAW_0001).',
    example: 'CHL',
  })
  code!: string;

  @ApiProperty({
    description:
      'Running counter of students ever created in this branch; source of the numeric suffix in studentCode.',
    example: 1,
  })
  studentSequence!: number;

  @ApiProperty({
    description: 'Whether the branch currently accepts logins and enrollments.',
    example: true,
  })
  isActive!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
