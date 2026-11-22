import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class RoomResponseDto {
  @ApiProperty({ description: 'Room unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: 'Branch this room belongs to.', format: 'uuid' })
  branchId!: string;

  @ApiProperty({ description: 'Room name.', example: 'Room 101' })
  name!: string;

  @ApiPropertyOptional({
    description: 'Seating capacity. Null means unlimited.',
    nullable: true,
    example: 25,
  })
  capacity!: number | null;

  @ApiProperty({
    description: 'Whether the room is currently active.',
    example: true,
  })
  isActive!: boolean;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
