import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';

export class CreateTeachingAssignmentDto {
  @ApiProperty({
    description:
      "Teacher being assigned. Must belong to the group's branch and be active.",
    format: 'uuid',
  })
  @IsUUID()
  teacherId!: string;

  @ApiProperty({
    description: 'Subject being taught. Must be active.',
    format: 'uuid',
  })
  @IsUUID()
  subjectId!: string;

  @ApiProperty({
    description:
      "Group this assignment is for. Determines the assignment's branch.",
    format: 'uuid',
  })
  @IsUUID()
  groupId!: string;
}
