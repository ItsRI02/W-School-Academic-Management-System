import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Min,
  MaxLength,
} from 'class-validator';

export class CreateRoomDto {
  @ApiProperty({
    description: 'Room name, unique within its branch.',
    maxLength: 100,
    example: 'Room 101',
  })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({
    description: 'Seating capacity. Omit for unlimited.',
    minimum: 1,
    example: 25,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;

  @ApiPropertyOptional({
    description:
      'Branch to assign the room to. Required when the caller is SUPER_ADMIN. Ignored when the caller is ' +
      "ADMIN — an ADMIN's own assigned branch is always used instead.",
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Whether the room is active on creation.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
