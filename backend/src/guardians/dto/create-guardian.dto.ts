import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateGuardianDto {
  @ApiProperty({
    description: "Guardian's first name.",
    maxLength: 100,
    example: 'Karim',
  })
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty({
    description: "Guardian's last name.",
    maxLength: 100,
    example: 'Ben',
  })
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiProperty({
    description: "Guardian's contact phone number.",
    maxLength: 30,
    example: '0550000020',
  })
  @IsString()
  @MaxLength(30)
  phone!: string;

  @ApiPropertyOptional({
    description: "Guardian's email address.",
    format: 'email',
  })
  @IsOptional()
  @IsEmail()
  email?: string;
}
