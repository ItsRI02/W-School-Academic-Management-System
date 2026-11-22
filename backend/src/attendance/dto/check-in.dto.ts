import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class CheckInDto {
  @ApiProperty({
    description:
      "Student's barcode-scannable code (Student.studentCode), not the internal id.",
    example: 'STU_CHL_0001',
  })
  @IsString()
  studentCode!: string;
}
