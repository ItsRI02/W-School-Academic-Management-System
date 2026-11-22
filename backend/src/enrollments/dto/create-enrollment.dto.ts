import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CreateEnrollmentDto {
  @ApiProperty({ description: 'Student to enroll.', format: 'uuid' })
  @IsUUID()
  studentId!: string;

  @ApiProperty({
    description:
      'Group to enroll the student into. The course and course term are derived from this group — there is ' +
      'no separate courseId field, so a caller cannot submit a group and a course that disagree with each other.',
    format: 'uuid',
  })
  @IsUUID()
  groupId!: string;
}
