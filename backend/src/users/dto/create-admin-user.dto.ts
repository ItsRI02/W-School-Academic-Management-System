import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

// Intentionally no role field: this route creates ADMIN accounts only. Creating
// another SUPER_ADMIN is not required by any current workflow.
export class CreateAdminUserDto {
  @ApiProperty({ description: "Admin's first name.", maxLength: 100 })
  @IsString()
  @MaxLength(100)
  firstName!: string;

  @ApiProperty({ description: "Admin's last name.", maxLength: 100 })
  @IsString()
  @MaxLength(100)
  lastName!: string;

  @ApiProperty({
    description: 'Login email, must be unique across the academy.',
    format: 'email',
  })
  @IsEmail()
  email!: string;

  @ApiProperty({
    description: 'Initial password.',
    minLength: 8,
    example: 'Str0ngPass!',
  })
  @IsString()
  @MinLength(8)
  password!: string;

  @ApiProperty({
    description: 'Branch this admin is scoped to. Required — an ADMIN must always have a branch.',
    format: 'uuid',
  })
  @IsString()
  branchId!: string;
}
