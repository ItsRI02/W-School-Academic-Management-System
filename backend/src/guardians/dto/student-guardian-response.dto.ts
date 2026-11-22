import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { GuardianRelationship } from '../../../generated/prisma/client';

export class StudentGuardianResponseDto {
  @ApiProperty({ description: 'Guardian unique identifier.', format: 'uuid' })
  guardianId!: string;

  @ApiProperty({ description: "Guardian's first name." })
  firstName!: string;

  @ApiProperty({ description: "Guardian's last name." })
  lastName!: string;

  @ApiProperty({ description: "Guardian's contact phone number." })
  phone!: string;

  @ApiPropertyOptional({
    description: "Guardian's email address.",
    nullable: true,
    format: 'email',
  })
  email!: string | null;

  @ApiProperty({
    description: "This guardian's relationship to the student.",
    enum: GuardianRelationship,
  })
  relationship!: GuardianRelationship;

  @ApiProperty({
    description:
      'Whether this guardian is the primary contact for the student.',
  })
  isPrimary!: boolean;
}
