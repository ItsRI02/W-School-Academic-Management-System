import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { UserRole } from '../../../generated/prisma/client';

export class AuthUserResponseDto {
  @ApiProperty({
    description:
      'Id of the authenticated user, taken from the JWT "sub" claim.',
    format: 'uuid',
  })
  userId!: string;

  @ApiProperty({
    description: "Authenticated user's email address.",
    format: 'email',
  })
  email!: string;

  @ApiProperty({
    description: 'Role of the authenticated user.',
    enum: UserRole,
    example: UserRole.ADMIN,
  })
  role!: UserRole;

  @ApiPropertyOptional({
    description:
      'Branch the authenticated user is assigned to. Always null for SUPER_ADMIN.',
    format: 'uuid',
    nullable: true,
  })
  branchId!: string | null;
}
