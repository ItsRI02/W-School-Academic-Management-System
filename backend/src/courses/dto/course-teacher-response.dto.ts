import { ApiProperty } from '@nestjs/swagger';

export class CourseTeacherResponseDto {
  @ApiProperty({ description: 'Teacher unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: "Teacher's first name." })
  firstName!: string;

  @ApiProperty({ description: "Teacher's last name." })
  lastName!: string;

  @ApiProperty({
    description: 'Branch this teacher belongs to.',
    format: 'uuid',
  })
  branchId!: string;

  @ApiProperty({
    description: 'Timestamp the teacher was rostered onto this course.',
    format: 'date-time',
  })
  assignedAt!: Date;
}
