import { ApiProperty } from '@nestjs/swagger';

import { GuardianRelationship } from '../../../generated/prisma/client';
import { GuardianResponseDto } from './guardian-response.dto';

export class StudentGuardianLinkResponseDto {
  @ApiProperty({ description: 'Id of the linked student.', format: 'uuid' })
  studentId!: string;

  @ApiProperty({ description: 'Id of the linked guardian.', format: 'uuid' })
  guardianId!: string;

  @ApiProperty({
    description: "Guardian's family relationship to the student.",
    enum: GuardianRelationship,
    example: GuardianRelationship.FATHER,
  })
  relationship!: GuardianRelationship;

  @ApiProperty({
    description:
      'Whether this guardian is the primary contact for the student.',
    example: true,
  })
  isPrimary!: boolean;

  @ApiProperty({
    description: 'Soft-delete flag for this student-guardian link.',
    example: false,
  })
  isDeleted!: boolean;

  @ApiProperty({
    description: 'Full guardian record.',
    type: GuardianResponseDto,
  })
  guardian!: GuardianResponseDto;
}
