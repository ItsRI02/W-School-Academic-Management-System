import { ApiProperty } from '@nestjs/swagger';

import { EnrollmentStatus } from '../../../generated/prisma/client';

export class GroupStudentResponseDto {
  @ApiProperty({ description: 'Enrollment unique identifier.', format: 'uuid' })
  enrollmentId!: string;

  @ApiProperty({ description: 'Student unique identifier.', format: 'uuid' })
  studentId!: string;

  @ApiProperty({ description: 'Student code.', example: 'STU_CHL_0001' })
  studentCode!: string;

  @ApiProperty({ description: "Student's first name." })
  firstName!: string;

  @ApiProperty({ description: "Student's last name." })
  lastName!: string;

  @ApiProperty({
    description: "The student's own branch id.",
    format: 'uuid',
  })
  branchId!: string;

  @ApiProperty({ description: 'Enrollment status.', enum: EnrollmentStatus })
  status!: EnrollmentStatus;

  @ApiProperty({
    description: 'Timestamp the student was enrolled.',
    format: 'date-time',
  })
  enrolledAt!: Date;
}
