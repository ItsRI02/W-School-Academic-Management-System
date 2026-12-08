import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

// No password here: password changes go through POST /users/:id/reset-password
// only, keeping password reset distinct from profile editing.
export class UpdateAdminUserDto {
  @ApiPropertyOptional({ description: "Admin's first name.", maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  firstName?: string;

  @ApiPropertyOptional({ description: "Admin's last name.", maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastName?: string;

  @ApiPropertyOptional({ description: 'Login email.', format: 'email' })
  @IsOptional()
  @IsEmail()
  email?: string;

  @ApiPropertyOptional({
    description: 'Branch this admin is scoped to.',
    format: 'uuid',
  })
  @IsOptional()
  @IsString()
  branchId?: string;

  @ApiPropertyOptional({ description: 'Whether the account can log in.' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
