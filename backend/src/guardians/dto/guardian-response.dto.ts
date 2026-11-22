import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class GuardianResponseDto {
  @ApiProperty({ description: 'Guardian unique identifier.', format: 'uuid' })
  id!: string;

  @ApiProperty({ description: "Guardian's first name." })
  firstName!: string;

  @ApiProperty({ description: "Guardian's last name." })
  lastName!: string;

  @ApiProperty({ description: "Guardian's contact phone number." })
  phone!: string;

  @ApiPropertyOptional({
    description: "Guardian's email address.",
    nullable: true,
    format: 'email',
  })
  email!: string | null;

  @ApiProperty({ description: 'Soft-delete flag.', example: false })
  isDeleted!: boolean;

  @ApiProperty({ description: 'Creation timestamp.', format: 'date-time' })
  createdAt!: Date;

  @ApiProperty({ description: 'Last update timestamp.', format: 'date-time' })
  updatedAt!: Date;
}
