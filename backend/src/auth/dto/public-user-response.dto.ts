import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { UserRole } from '../../../generated/prisma/client';
import { BranchSummaryResponseDto } from './branch-summary-response.dto';

export class PublicUserResponseDto {
  @ApiPropertyOptional({
    description:
      'Temporary credentials require a password change before academic access.',
  })
  mustChangePassword?: boolean;

  @ApiProperty({ description: 'User unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: "User's first name.", example: 'Admin' })
  firstName!: string;

  @ApiProperty({ description: "User's last name.", example: 'Kowalski' })
  lastName!: string;

  @ApiProperty({
    description: "User's email address, used as the login identifier.",
    format: 'email',
    example: 'admin@example.com',
  })
  email!: string;

  @ApiProperty({
    description:
      'Role assigned to the user. SUPER_ADMIN manages every branch; ADMIN is restricted to a single branch.',
    enum: UserRole,
    example: UserRole.ADMIN,
  })
  role!: UserRole;

  @ApiPropertyOptional({
    description:
      'Id of the branch the user is assigned to. Always null for SUPER_ADMIN.',
    format: 'uuid',
    nullable: true,
  })
  branchId!: string | null;

  @ApiPropertyOptional({
    description: 'Summary of the assigned branch. Always null for SUPER_ADMIN.',
    type: BranchSummaryResponseDto,
    nullable: true,
  })
  branch!: BranchSummaryResponseDto | null;
}
