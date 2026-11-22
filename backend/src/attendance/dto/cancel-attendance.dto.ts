import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class CancelAttendanceDto {
  @ApiPropertyOptional({
    description: 'Optional reason for the correction.',
    maxLength: 500,
    example: 'Student left early',
  })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
