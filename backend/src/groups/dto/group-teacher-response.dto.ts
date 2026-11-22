import { ApiProperty } from '@nestjs/swagger';

export class GroupTeacherResponseDto {
  @ApiProperty({ description: 'Teacher unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: "Teacher's first name." })
  firstName!: string;

  @ApiProperty({ description: "Teacher's last name." })
  lastName!: string;

  @ApiProperty({ description: 'Whether the teacher is currently active.' })
  isActive!: boolean;
}
