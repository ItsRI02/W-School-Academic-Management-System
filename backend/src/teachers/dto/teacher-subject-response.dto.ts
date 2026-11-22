import { ApiProperty } from '@nestjs/swagger';

export class TeacherSubjectResponseDto {
  @ApiProperty({ description: 'Subject unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Subject name.', example: 'Mathematics' })
  name!: string;
}
