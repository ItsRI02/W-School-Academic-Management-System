import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { UserRole } from '../../../generated/prisma/client';

class TeacherRankSummaryDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;
}

// Deliberately has no password / passwordHash field.
export class TeacherAccountResponseDto {
  @ApiProperty({ format: 'uuid' })
  teacherId!: string;

  @ApiProperty()
  firstName!: string;

  @ApiProperty()
  lastName!: string;

  @ApiProperty({ format: 'uuid' })
  branchId!: string;

  @ApiProperty({
    description: 'False until SUPER_ADMIN has set an email and password.',
  })
  hasAccount!: boolean;

  @ApiPropertyOptional({
    description: 'Login email.',
    format: 'email',
    nullable: true,
  })
  email!: string | null;

  @ApiPropertyOptional({ enum: UserRole, nullable: true })
  role!: UserRole | null;

  @ApiPropertyOptional({ format: 'date-time', nullable: true })
  lastLoginAt!: Date | null;

  @ApiPropertyOptional({ type: TeacherRankSummaryDto, nullable: true })
  rank!: TeacherRankSummaryDto | null;

  @ApiPropertyOptional({ nullable: true })
  score!: number | null;

  @ApiProperty({
    description: 'Currently configured score range (inclusive).',
    example: { min: 0, max: 100 },
  })
  scoreRange!: { min: number; max: number };
}
