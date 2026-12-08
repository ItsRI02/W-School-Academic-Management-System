import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MinLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({
    description: 'Registered email address of the account.',
    format: 'email',
    example: 'admin@example.com',
  })
  @IsEmail()
  email!: string;

  @ApiProperty({
    description: 'Account password.',
    minLength: 6,
    example: 'Admin123!',
  })
  @IsString()
  @MinLength(6)
  password!: string;
}
