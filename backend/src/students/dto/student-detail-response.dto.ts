import { ApiProperty } from '@nestjs/swagger';

import { BranchResponseDto } from '../../branches/dto/branch-response.dto';
import { EnrollmentResponseDto } from './enrollment-response.dto';
import { StudentGuardianResponseDto } from './student-guardian-response.dto';
import { StudentResponseDto } from './student-response.dto';

export class StudentDetailResponseDto extends StudentResponseDto {
  @ApiProperty({
    description: 'Full branch record this student belongs to.',
    type: BranchResponseDto,
  })
  branch!: BranchResponseDto;

  @ApiProperty({
    description: 'Active (non soft-deleted) guardian links for this student.',
    type: [StudentGuardianResponseDto],
  })
  guardians!: StudentGuardianResponseDto[];

  @ApiProperty({
    description:
      'Active (non soft-deleted) course-session enrollments for this student.',
    type: [EnrollmentResponseDto],
  })
  enrollments!: EnrollmentResponseDto[];
}
