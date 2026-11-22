import { ApiProperty } from '@nestjs/swagger';

export class TeacherCourseResponseDto {
  @ApiProperty({ description: 'Course unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Course name.', example: 'English A1' })
  name!: string;

  @ApiProperty({
    description: 'Timestamp the teacher was rostered onto this course.',
    format: 'date-time',
  })
  assignedAt!: Date;
}
