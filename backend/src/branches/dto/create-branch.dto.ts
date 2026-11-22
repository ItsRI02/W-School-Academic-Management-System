import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateBranchDto {
  @ApiProperty({
    description: 'Unique branch display name.',
    maxLength: 100,
    example: 'Algiers Branch',
  })
  @IsString()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    description: 'Physical address of the branch.',
    maxLength: 255,
    example: 'Algiers, Algeria',
  })
  @IsString()
  @MaxLength(255)
  address!: string;

  @ApiPropertyOptional({
    description: 'Contact phone number.',
    maxLength: 30,
    example: '0550000003',
  })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  phone?: string;

  @ApiProperty({
    description:
      'Unique short branch code, used as part of generated student codes (e.g. STU_ALG_0001).',
    maxLength: 10,
    example: 'ALG',
  })
  @IsString()
  @MaxLength(10)
  code!: string;

  @ApiPropertyOptional({
    description: 'Whether the branch is active on creation.',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
