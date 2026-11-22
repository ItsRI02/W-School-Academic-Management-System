import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

// لا حقل role هنا عن قصد — هذا المسار يُنشئ حسابات ADMIN فقط. إنشاء
// SUPER_ADMIN آخر ليس مطلوباً من أي تدفّق عمل حالي، فلا داعي لدعمه.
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
