import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength } from 'class-validator';

export class UpdateAttendanceNoteDto {
  @ApiProperty({
    description:
      'Note text for this attendance record. Send an empty string to clear it.',
    maxLength: 1000,
  })
  @IsString()
  @MaxLength(1000)
  note!: string;
}
