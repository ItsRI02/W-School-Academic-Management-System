import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { UserRole } from '../../../generated/prisma/client';

// Intentionally omit passwordHash, tokenVersion and refreshToken; no
// sensitive field is returned directly from Prisma User.
export class UserResponseDto {
  @ApiProperty({ description: 'User unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: "User's first name." })
  firstName!: string;

  @ApiProperty({ description: "User's last name." })
  lastName!: string;

  @ApiProperty({ description: 'Login email.', format: 'email' })
  email!: string;

  @ApiProperty({ description: 'Role.', enum: UserRole })
  role!: UserRole;

  @ApiPropertyOptional({
    description: 'Branch this user is assigned to. Null for SUPER_ADMIN.',
    format: 'uuid',
    nullable: true,
  })
  branchId!: string | null;

  @ApiProperty({ description: 'Whether the account can currently log in.' })
  isActive!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiPropertyOptional({
    description: 'Last successful login timestamp.',
    format: 'date-time',
    nullable: true,
  })
  lastLoginAt!: Date | null;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
