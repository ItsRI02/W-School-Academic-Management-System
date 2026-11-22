import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class UpdateEnrollmentDto {
  @ApiProperty({
    description:
      'Move the student to a different group within the same course term. To change course entirely, cancel ' +
      'this enrollment and create a new one.',
    format: 'uuid',
  })
  @IsString()
  groupId!: string;
}
