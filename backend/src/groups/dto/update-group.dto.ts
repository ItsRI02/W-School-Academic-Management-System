import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';

export class UpdateGroupDto {
  @ApiPropertyOptional({ description: 'Group name.', maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional({
    description: 'Maximum number of students. Must be greater than zero.',
    minimum: 1,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  capacity?: number;

  @ApiPropertyOptional({
    description:
      "Replaces the group's full teacher roster (at least one). Omit to leave the current roster " +
      'untouched. Teachers removed from the roster keep their history on existing Schedules/Sessions but ' +
      'can no longer be picked for new ones in this group.',
    type: [String],
  })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  teacherIds?: string[];

  @ApiPropertyOptional({ description: 'Whether the group is active.' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
