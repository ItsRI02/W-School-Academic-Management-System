import { ApiProperty } from '@nestjs/swagger';

import { BranchResponseDto } from '../../branches/dto/branch-response.dto';
import { EnrollmentResponseDto } from '../../enrollments/dto/enrollment-response.dto';
import { StudentGuardianLinkResponseDto } from './student-guardian-response.dto';
import { StudentResponseDto } from './student-response.dto';

export class StudentDetailResponseDto extends StudentResponseDto {
  @ApiProperty({
    description: 'Full branch record this student belongs to.',
    type: BranchResponseDto,
  })
  branch!: BranchResponseDto;

  @ApiProperty({
    description: 'Active (non soft-deleted) guardian links for this student.',
    type: [StudentGuardianLinkResponseDto],
  })
  guardians!: StudentGuardianLinkResponseDto[];

  @ApiProperty({
    description:
      'Active (non soft-deleted) course enrollments for this student.',
    type: [EnrollmentResponseDto],
  })
  enrollments!: EnrollmentResponseDto[];
}
