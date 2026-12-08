import { ApiProperty } from '@nestjs/swagger';

import { GuardianRelationship } from '../../../generated/prisma/client';

export class GuardianStudentResponseDto {
  @ApiProperty({ description: 'Student unique identifier.', format: 'uuid' })
  studentId!: string;

  @ApiProperty({ description: 'Student code.', example: 'STU_WAW_0001' })
  studentCode!: string;

  @ApiProperty({ description: "Student's first name." })
  firstName!: string;

  @ApiProperty({ description: "Student's last name." })
  lastName!: string;

  @ApiProperty({
    description: "The guardian's relationship to this student.",
    enum: GuardianRelationship,
  })
  relationship!: GuardianRelationship;

  @ApiProperty({
    description:
      'Whether this guardian is the primary contact for this student.',
  })
  isPrimary!: boolean;
}
