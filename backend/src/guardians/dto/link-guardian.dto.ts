import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsOptional } from 'class-validator';

import { GuardianRelationship } from '../../../generated/prisma/client';

export class LinkGuardianDto {
  @ApiProperty({
    description: "The guardian's relationship to the student.",
    enum: GuardianRelationship,
    example: GuardianRelationship.FATHER,
  })
  @IsEnum(GuardianRelationship)
  relationship!: GuardianRelationship;

  @ApiPropertyOptional({
    description:
      'Whether this guardian is the primary contact for the student.',
    default: false,
  })
  @IsOptional()
  @IsBoolean()
  isPrimary?: boolean;
}
